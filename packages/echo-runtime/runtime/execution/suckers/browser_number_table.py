"""Read literal defaults from labelled, visible parameter tables.

Only the browser can establish the relationship between cells. Neither a
paragraph made to resemble a row nor a model-supplied column index qualifies.
"""

from __future__ import annotations

import re

# Used only for the opt-in parameter mode. Never click the links in cells.
TABLES = r"""
  const readDefaults=(scope,within,readable,unsafe)=>{
    const tables=scope.querySelectorAll("table");
    if(tables.length>640)return null;
    const rows=[],omit=new Set(),proof=[];
    let checked=0,chars=0;
    const label=n=>n.innerText.replace(/\s+/g," ").trim();
    const invalid='[aria-hidden=true],[hidden],[inert],button,script,style,template,form,input,textarea,select,svg,img,iframe,del,s,sup,sub,ins,[contenteditable]';
    const simple=td=>{
      if(!td||td.rowSpan!==1||td.colSpan!==1||!readable(td)||td.querySelector(invalid)||
        td.matches(unsafe)||td.querySelector(unsafe))return false;
      const nested=td.querySelectorAll("*");
      if(nested.length>18||td.querySelectorAll("p").length>1)return false;
      return [...nested].every(n=>{
        if(!n.matches("code,p,em,strong,i,b,span,abbr,kbd,a"))return false;
        if(n.matches("a")&&!(n.getAttribute('href')||'').startsWith('#'))return false;
        // A local permalink with no text contributes no cell value.
        if(n.matches('a')&&!n.textContent.trim()&&!n.children.length)return true;
        return readable(n);
      });
    };
    const role=s=>{
      const x=s.toLowerCase();
      if(["config option","option","property","parameter","name","setting","参数","选项","属性","名称"].includes(x))return "key";
      if(["default","default value","默认值","缺省值"].includes(x))return "value";
      if(["description","meaning","说明","描述"].includes(x))return "description";
      if(["type","类型"].includes(x))return "type";
      if(["version","版本"].includes(x))return "version";
      if(["global configuration","global config","全局配置"].includes(x))return "global";
      return "";
    };
    for(const table of tables){
      if(!within(table)||table.closest('aside,nav,[role=navigation],pre,blockquote,figure')||
         table.parentElement?.closest("table")||table.querySelector("table")||!table.tHead||
         table.tHead.rows.length!==1||!table.tBodies.length||table.tFoot)continue;
      const heads=[...table.tHead.rows[0].cells];
      if(heads.length<3||heads.length>6||heads.some(c=>c.tagName!=="TH"))continue;
      const labels=heads.map(label),fields=labels.map(role);
      if(fields.includes("")||new Set(fields).size!==fields.length||
         ["key","value","description"].some(k=>!fields.includes(k)))continue;
      // A global-configuration column may point to a glossary. It is
      // metadata only. Never use this link for navigation or data.
      const meta=(c,i)=>{
        const a=c.firstElementChild;
        return fields[i]==="global"&&readable(c)&&!c.querySelector(invalid)&&
          !c.querySelector(unsafe)&&c.children.length===1&&a.matches("a[href]")&&
          !a.children.length&&readable(a)&&label(c)===label(a)&&
          !a.matches("[target],[download],[ping]")&&
          /^\/[a-z0-9_/.-]+(?:#[a-z0-9_-]+)?$/i.test(a.getAttribute("href"))&&a.origin===location.origin;
      };
      if(!readable(table)||!heads.every((c,i)=>simple(c)||meta(c,i)))continue;
      if(table.rows.length>512||table.querySelector('[rowspan]:not([rowspan="1"]),[colspan]:not([colspan="1"])'))continue;
      const ix=fields.indexOf('key'),value=fields.indexOf('value'),type=fields.indexOf('type');
      const header=labels[value];
      const version=fields.indexOf("version"),global=fields.indexOf("global");
      for(const body of table.tBodies)for(const tr of body.rows){
        if(++checked>2400)return null;
        if(tr.cells.length!==heads.length||!readable(tr))continue;
        const key=label(tr.cells[ix]);
        if(!key||key.length>80)continue;
        const token=label(tr.cells[value]);
        if(!/^[0-9][0-9,.]{0,17}$/.test(token)||
           version>=0&&label(tr.cells[version])!==""||
           global>=0&&!["","×"].includes(label(tr.cells[global]))||
           type>=0&&!/^(?:number|int(?:eger)?|float|decimal|double|数值|数字|整数)$/i.test(label(tr.cells[type]))||
           [...tr.cells].some((td,i)=>td.tagName!=="TD"&&!(td.tagName==="TH"&&i===ix&&td.scope==="row")||!simple(td))){
          omit.add(key.toLowerCase());
          continue;
        }
        const description=label(tr.cells[fields.indexOf("description")]);
        chars+=key.length+description.length+token.length+header.length;
        if(chars>90000||rows.length>=320)return null;
        rows.push([key,header,token,description]);
        // Preserve the complete typed row and column roles for verification.
        // Only the four public fields above can be passed to the planner.
        proof.push([labels,[...tr.cells].map(label)]);
      }
    }
    return [rows,[...omit].sort(),proof];
  };
"""

SEPARATOR = " │ "
_KEY = re.compile(r"(?:[a-zA-Z]+(?:_[a-zA-Z]+){0,6}|[\u3400-\u9fff]{2,28})")
_LABEL = re.compile(r"(?:default(?: value)?|默认值|缺省值)", re.I)


def table_value(statement: str, number: re.Pattern[str]) -> str:
    """The named default cell is authoritative. Never infer a number from prose."""
    values = statement.split(SEPARATOR)
    if len(values) != 4 or statement.count("│") != 3:
        return ""
    key, heading, raw, description = values
    if (
        not _KEY.fullmatch(key)
        or not _LABEL.fullmatch(heading)
        or not number.fullmatch(raw)
        or not description
        or description != description.strip()
        or not description[0].isalnum()
    ):
        return ""
    # A repeated mention of the exact value is allowed. A second number
    # (including a differently scaled or rounded value) could change the scope.
    rest = re.sub(r"(?<![\w/.,−–+-])" + re.escape(raw) + r"(?![\w/−–-]|[.,]\d)", "", description)
    return "" if re.search(r"\d", rest) else raw
