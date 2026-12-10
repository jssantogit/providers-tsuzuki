// Narrow, bounded parser for public catalog markup. It never executes scripts,
// reads session storage, handles challenges, or parses a protected reader.
const MAX_HTML=2*1024*1024;
const VOID=new Set(["area","base","br","col","embed","hr","img","input","link","meta","param","source","track","wbr"]);
const SITES={br:"https://br.comikey.com",global:"https://comikey.com"};
function invalid(){throw Error("MangaAll invalid API response")}
function htmlText(raw) {
  return raw.replace(/&(?:#([0-9]+)|#x([0-9a-f]+)|(amp|lt|gt|quot|apos|nbsp|rsquo|lsquo|ndash|mdash));/gi,(all,dec,hex,named)=>{
    if(dec||hex) {
      const cp=dec?Number(dec):parseInt(hex,16);
      return Number.isInteger(cp)&&cp>0&&cp<=0x10ffff&&!(cp>=0xd800&&cp<=0xdfff)?String.fromCodePoint(cp):all;
    }
    return {amp:"&",lt:"<",gt:">",quot:'"',apos:"'",nbsp:" ",rsquo:"’",lsquo:"‘",ndash:"–",mdash:"—"}[named.toLowerCase()]??all;
  });
}
function attributes(raw) {
  const result=Object.create(null);
  const re=/([^\s"'<>\/=]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>]+)))?/g;
  let m;
  while((m=re.exec(raw))) {
    const key=m[1].toLowerCase();
    if(Object.hasOwn(result,key))invalid();
    result[key]=htmlText(m[2]??m[3]??m[4]??"");
  }
  return result;
}
function parse(html) {
  if(typeof html!=="string"||!html.length||html.length>MAX_HTML)invalid();
  const root={tag:"#root",attrs:{},children:[],text:"",parts:[]},stack=[root];
  const token=/<!--[\s\S]*?-->|<![^>]*>|<\/?([A-Za-z][\w:-]*)(?:"[^"]*"|'[^']*'|[^'">])*?>|[^<]+|</g;
  let m,nodes=0;
  while((m=token.exec(html))) {
    const raw=m[0],tag=m[1]?.toLowerCase();
    if(raw.startsWith("<!"))continue;
    if(!tag) {
      const value=htmlText(raw);
      stack.at(-1).text+=value;
      stack.at(-1).parts.push(value);
      continue;
    }
    if(raw.startsWith("</")) {
      for(let i=stack.length-1;i>0;i--)if(stack[i].tag===tag){stack.length=i;break}
      continue;
    }
    if(++nodes>30000||stack.length>120)invalid();
    const node={tag,attrs:attributes(raw.slice(1+tag.length,-1).replace(/\/$/,"")),children:[],text:"",parts:[]};
    stack.at(-1).children.push(node);
    stack.at(-1).parts.push(node);
    // Script content is only retained as inert data for the one public
    // catalog metadata element. Other scripts and styles are discarded.
    if(tag==="script"||tag==="style") {
      const end=new RegExp("</"+tag+"\\s*>","ig");end.lastIndex=token.lastIndex;
      const close=end.exec(html);if(!close)invalid();
      if(tag==="script"&&node.attrs.id==="comic")node.text=html.slice(token.lastIndex,close.index);
      token.lastIndex=end.lastIndex;continue;
    }
    if(!VOID.has(tag)&&!raw.endsWith("/>"))stack.push(node);
  }
  return root;
}
function hasClass(node,name){return (node.attrs.class??"").split(/\s+/).includes(name)}
function descendants(node,predicate,result=[]) {
  for(const child of node.children) {
    if(predicate(child))result.push(child);
    descendants(child,predicate,result);
  }
  return result;
}
function rawTextOf(node){return node.parts.map(part=>typeof part==="string"?part:rawTextOf(part)).join("")}
function textOf(node){return rawTextOf(node).replace(/\s+/g," ").trim()}
export function parseComikeySearchHtml(html) {
  const root=parse(html),listings=descendants(root,n=>n.tag==="div"&&hasClass(n,"series-listing")&&n.attrs["data-view"]==="list");
  if(listings.length!==1)invalid();
  const listing=listings[0],lists=listing.children.filter(n=>n.tag==="ul");
  if(lists.length!==1)invalid();
  const items=[];
  for(const li of lists[0].children.filter(n=>n.tag==="li")) {
    const data=descendants(li,n=>n.tag==="div"&&hasClass(n,"series-data"));
    if(data.length!==1)invalid();
    const names=descendants(data[0],n=>n.tag==="span"&&hasClass(n,"title"));
    if(names.length!==1)invalid();
    const links=descendants(names[0],n=>n.tag==="a"&&typeof n.attrs.href==="string");
    if(links.length!==1)invalid();
    const title=textOf(links[0]);if(!title)invalid();
    items.push({url:links[0].attrs.href,title});
  }
  const pagination=descendants(root,n=>n.tag==="ul"&&hasClass(n,"pagination"));
  const hasNext=pagination.some(n=>n.children.some(c=>c.tag==="li"&&hasClass(c,"next-page")&&!hasClass(c,"disabled")));
  return {items,hasNext};
}
export function parseComikeyDetailHtml(html) {
  const root=parse(html),scripts=descendants(root,n=>n.tag==="script"&&n.attrs.id==="comic");
  if(scripts.length!==1)invalid();
  let result;try{result=JSON.parse(scripts[0].text)}catch{invalid()}
  if(!result||typeof result!=="object"||Array.isArray(result)||typeof result.link!=="string"||
      typeof result.name!=="string"||![0,1,2].includes(result.format))invalid();
  return {link:result.link,name:result.name,format:result.format,author:result.author,artist:result.artist};
}
async function document(site,url) {
  const origin=SITES[site];
  if(!origin||typeof url!=="string"||!url.startsWith(origin+"/comics/")||
      /[\\\x00-\x20\x7f#]/u.test(url))invalid();
  const raw=await globalThis.tsuzuki.http.request("GET",url,JSON.stringify({
    Accept:"text/html,application/xhtml+xml",
    Referer:origin+"/",
    "User-Agent":"Tsuzuki-MangaAll/0.1 (+https://github.com/jssantogit/providers-tsuzuki)",
  }));
  let r;try{r=JSON.parse(raw)}catch{throw Error("MangaAll invalid HTTP response")}
  if(!Number.isInteger(r?.statusCode))throw Error("MangaAll invalid HTTP response");
  if(r.statusCode<200||r.statusCode>=300){const e=Error("MangaAll HTTP "+r.statusCode);e.httpStatus=r.statusCode;throw e}
  if(typeof r.body!=="string"||r.body.length>MAX_HTML)throw Error("MangaAll invalid response size");
  return r.body;
}
export async function publicComikeySearch({site,url}){return parseComikeySearchHtml(await document(site,url))}
export async function publicComikeyDetail({site,id,slug}){
  if(!/^[0-9]{1,12}$/.test(id)||!/^[a-z0-9-]{1,100}$/.test(slug))invalid();
  return parseComikeyDetailHtml(await document(site,SITES[site]+"/comics/"+slug+"/"+id+"/"));
}
