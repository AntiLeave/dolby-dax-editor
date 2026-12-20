/**
 * Small, dependency-free XML parser / serializer that keeps the original
 * formatting (indentation, line endings, attribute quotes, comments, ...).
 * DAX files are simple XML documents, so a lossless AST makes editing and
 * regenerating tuning blocks predictable and easy to test.
 */

export type XmlAttrQuote = '"' | "'";

export interface XmlAttr {
  name: string;
  value: string;
  quote: XmlAttrQuote;
}

export interface XmlElement {
  type: "element";
  name: string;
  attrs: XmlAttr[];
  children: XmlNode[];
  selfClosing: boolean;
}

export interface XmlText {
  type: "text";
  value: string;
}

export interface XmlComment {
  type: "comment";
  value: string;
}

export interface XmlCdata {
  type: "cdata";
  value: string;
}

export interface XmlPi {
  type: "pi";
  raw: string;
}

export interface XmlDoctype {
  type: "doctype";
  raw: string;
}

export type XmlNode =
  | XmlElement
  | XmlText
  | XmlComment
  | XmlCdata
  | XmlPi
  | XmlDoctype;

export interface XmlDocument {
  children: XmlNode[];
}

export class XmlParseError extends Error {
  readonly line: number;
  readonly column: number;

  constructor(message: string, line: number, column: number) {
    super(`${message}（第 ${line} 行，第 ${column} 列）`);
    this.name = "XmlParseError";
    this.line = line;
    this.column = column;
  }
}

const NAME_START = /[A-Za-z_:]/;
const NAME_CHAR = /[A-Za-z0-9_.:-]/;

function positionOf(source: string, offset: number): { line: number; column: number } {
  let line = 1;
  let column = 1;
  for (let i = 0; i < offset && i < source.length; i++) {
    if (source[i] === "\n") {
      line++;
      column = 1;
    } else {
      column++;
    }
  }
  return { line, column };
}

function decodeEntities(raw: string, source: string, offset: number): string {
  if (!raw.includes("&")) return raw;
  return raw.replace(/&([^;\s]+);/g, (match, entity: string, at: number) => {
    switch (entity) {
      case "amp":
        return "&";
      case "lt":
        return "<";
      case "gt":
        return ">";
      case "quot":
        return '"';
      case "apos":
        return "'";
      default:
        break;
    }
    if (entity.startsWith("#x") || entity.startsWith("#X")) {
      const code = Number.parseInt(entity.slice(2), 16);
      if (Number.isFinite(code) && code >= 0 && code <= 0x10ffff) {
        return String.fromCodePoint(code);
      }
    } else if (entity.startsWith("#")) {
      const code = Number.parseInt(entity.slice(1), 10);
      if (Number.isFinite(code) && code >= 0 && code <= 0x10ffff) {
        return String.fromCodePoint(code);
      }
    }
    const pos = positionOf(source, offset + at);
    throw new XmlParseError(`无法识别的 XML 实体 ${match}`, pos.line, pos.column);
  });
}

export function escapeXmlText(value: string): string {
  return value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

export function escapeXmlAttr(value: string, quote: XmlAttrQuote): string {
  let out = value.replace(/&/g, "&amp;").replace(/</g, "&lt;");
  if (quote === '"') {
    out = out.replace(/"/g, "&quot;");
  } else {
    out = out.replace(/'/g, "&apos;");
  }
  return out;
}

class Parser {
  private pos = 0;
  private rootSeen = false;
  private readonly src: string;

  constructor(source: string) {
    this.src = source;
  }

  private fail(message: string, at = this.pos): never {
    const pos = positionOf(this.src, at);
    throw new XmlParseError(message, pos.line, pos.column);
  }

  private skipWs(): void {
    while (this.pos < this.src.length && /\s/.test(this.src[this.pos])) {
      this.pos++;
    }
  }

  private readName(): string {
    if (this.pos >= this.src.length || !NAME_START.test(this.src[this.pos])) {
      this.fail("此处应为合法的 XML 标签或属性名");
    }
    const start = this.pos;
    this.pos++;
    while (this.pos < this.src.length && NAME_CHAR.test(this.src[this.pos])) {
      this.pos++;
    }
    return this.src.slice(start, this.pos);
  }

  parse(): XmlDocument {
    const doc: XmlDocument = { children: [] };
    const stack: XmlElement[] = [];

    while (this.pos < this.src.length) {
      if (this.src[this.pos] !== "<") {
        const next = this.src.indexOf("<", this.pos);
        const end = next === -1 ? this.src.length : next;
        const start = this.pos;
        const raw = this.src.slice(start, end);
        this.pos = end;
        const value = decodeEntities(raw, this.src, start);
        if (stack.length === 0 && value.trim() !== "") {
          this.fail("根元素之外不能包含文本内容", start);
        }
        this.append(doc, stack, { type: "text", value });
        continue;
      }

      if (this.src.startsWith("<!--", this.pos)) {
        const start = this.pos;
        this.pos += 4;
        const end = this.src.indexOf("-->", this.pos);
        if (end === -1) this.fail("注释未闭合（缺少 -->）", start);
        const value = this.src.slice(this.pos, end);
        this.pos = end + 3;
        this.append(doc, stack, { type: "comment", value });
        continue;
      }

      if (this.src.startsWith("<![CDATA[", this.pos)) {
        const start = this.pos;
        this.pos += 9;
        const end = this.src.indexOf("]]>", this.pos);
        if (end === -1) this.fail("CDATA 段未闭合（缺少 ]]>）", start);
        const value = this.src.slice(this.pos, end);
        this.pos = end + 3;
        this.append(doc, stack, { type: "cdata", value });
        continue;
      }

      if (this.src.startsWith("<?", this.pos)) {
        const start = this.pos;
        const end = this.src.indexOf("?>", this.pos + 2);
        if (end === -1) this.fail("处理指令未闭合（缺少 ?>）", start);
        this.pos = end + 2;
        this.append(doc, stack, { type: "pi", raw: this.src.slice(start, this.pos) });
        continue;
      }

      if (this.src.slice(this.pos, this.pos + 9).toUpperCase() === "<!DOCTYPE") {
        const start = this.pos;
        let depth = 0;
        let end = -1;
        for (let i = this.pos + 9; i < this.src.length; i++) {
          const ch = this.src[i];
          if (ch === "[") depth++;
          else if (ch === "]") depth = Math.max(0, depth - 1);
          else if (ch === ">" && depth === 0) {
            end = i;
            break;
          }
        }
        if (end === -1) this.fail("DOCTYPE 声明未闭合", start);
        this.pos = end + 1;
        this.append(doc, stack, { type: "doctype", raw: this.src.slice(start, this.pos) });
        continue;
      }

      if (this.src.startsWith("</", this.pos)) {
        const start = this.pos;
        this.pos += 2;
        const name = this.readName();
        this.skipWs();
        if (this.src[this.pos] !== ">") this.fail("闭合标签缺少 >", start);
        this.pos++;
        const open = stack.pop();
        if (!open) this.fail(`多余的闭合标签 </${name}>`, start);
        if (open.name !== name) {
          this.fail(`闭合标签 </${name}> 与 <${open.name}> 不匹配`, start);
        }
        continue;
      }

      this.parseOpenTag(doc, stack);
    }

    if (stack.length > 0) {
      const open = stack[stack.length - 1];
      this.fail(`标签 <${open.name}> 未闭合`);
    }
    if (!this.rootSeen) {
      this.fail("文档中没有根元素");
    }

    return doc;
  }

  private append(doc: XmlDocument, stack: XmlElement[], node: XmlNode): void {
    if (stack.length > 0) {
      stack[stack.length - 1].children.push(node);
    } else {
      doc.children.push(node);
    }
  }

  private parseOpenTag(doc: XmlDocument, stack: XmlElement[]): void {
    const start = this.pos;
    this.pos++; // <
    const name = this.readName();
    const attrs: XmlAttr[] = [];
    let selfClosing = false;

    while (true) {
      this.skipWs();
      if (this.pos >= this.src.length) this.fail(`标签 <${name}> 未闭合`, start);
      if (this.src.startsWith("/>", this.pos)) {
        this.pos += 2;
        selfClosing = true;
        break;
      }
      if (this.src[this.pos] === ">") {
        this.pos++;
        break;
      }

      const attrStart = this.pos;
      const attrName = this.readName();
      this.skipWs();
      if (this.src[this.pos] !== "=") this.fail(`属性 ${attrName} 缺少 =`, attrStart);
      this.pos++;
      this.skipWs();
      const quote = this.src[this.pos];
      if (quote !== '"' && quote !== "'") this.fail(`属性 ${attrName} 的值必须使用引号`, this.pos);
      this.pos++;
      const valueEnd = this.src.indexOf(quote, this.pos);
      if (valueEnd === -1) this.fail(`属性 ${attrName} 的值未闭合`, attrStart);
      const rawValue = this.src.slice(this.pos, valueEnd);
      if (rawValue.includes("<")) this.fail(`属性 ${attrName} 的值中不能包含 <`, this.pos);
      if (attrs.some((attr) => attr.name === attrName)) {
        this.fail(`标签 <${name}> 中属性 ${attrName} 重复`, attrStart);
      }
      attrs.push({
        name: attrName,
        value: decodeEntities(rawValue, this.src, this.pos),
        quote,
      });
      this.pos = valueEnd + 1;
    }

    const el: XmlElement = { type: "element", name, attrs, children: [], selfClosing };
    if (stack.length > 0) {
      stack[stack.length - 1].children.push(el);
    } else {
      if (this.rootSeen) this.fail("XML 文档只能有一个根元素", start);
      this.rootSeen = true;
      doc.children.push(el);
    }
    if (!selfClosing) stack.push(el);
  }
}

export function parseXml(source: string): XmlDocument {
  const clean = source.charCodeAt(0) === 0xfeff ? source.slice(1) : source;
  return new Parser(clean).parse();
}

export function serializeNode(node: XmlNode): string {
  switch (node.type) {
    case "text":
      return escapeXmlText(node.value);
    case "comment":
      return `<!--${node.value}-->`;
    case "cdata":
      return `<![CDATA[${node.value}]]>`;
    case "pi":
    case "doctype":
      return node.raw;
    case "element": {
      let out = `<${node.name}`;
      for (const attr of node.attrs) {
        out += ` ${attr.name}=${attr.quote}${escapeXmlAttr(attr.value, attr.quote)}${attr.quote}`;
      }
      if (node.children.length === 0 && node.selfClosing) {
        return `${out}/>`;
      }
      out += ">";
      for (const child of node.children) out += serializeNode(child);
      out += `</${node.name}>`;
      return out;
    }
  }
}

export function serializeXml(doc: XmlDocument): string {
  let out = "";
  for (const node of doc.children) out += serializeNode(node);
  return out;
}

export function cloneNode<T extends XmlNode>(node: T): T {
  switch (node.type) {
    case "element":
      return {
        type: "element",
        name: node.name,
        attrs: node.attrs.map((attr) => ({ ...attr })),
        children: node.children.map((child) => cloneNode(child)),
        selfClosing: node.selfClosing,
      } as T;
    case "text":
    case "comment":
    case "cdata":
    case "pi":
    case "doctype":
      return { ...node } as T;
  }
}

export function cloneDocument(doc: XmlDocument): XmlDocument {
  return { children: doc.children.map((node) => cloneNode(node)) };
}

export function isElement(node: XmlNode): node is XmlElement {
  return node.type === "element";
}

export function isWhitespaceText(node: XmlNode): node is XmlText {
  return node.type === "text" && node.value.trim() === "";
}

export function elementChildren(parent: XmlElement, tag?: string): XmlElement[] {
  const out: XmlElement[] = [];
  for (const child of parent.children) {
    if (child.type === "element" && (tag === undefined || child.name === tag)) out.push(child);
  }
  return out;
}

export function firstElementChild(parent: XmlElement, tag?: string): XmlElement | null {
  for (const child of parent.children) {
    if (child.type === "element" && (tag === undefined || child.name === tag)) return child;
  }
  return null;
}

export function getAttr(el: XmlElement, name: string): string | undefined {
  const attr = el.attrs.find((item) => item.name === name);
  return attr?.value;
}

export function setAttr(el: XmlElement, name: string, value: string): void {
  const attr = el.attrs.find((item) => item.name === name);
  if (attr) {
    attr.value = value;
  } else {
    el.attrs.push({ name, value, quote: '"' });
  }
}

export function removeAttr(el: XmlElement, name: string): void {
  el.attrs = el.attrs.filter((attr) => attr.name !== name);
}

export function findRootElement(doc: XmlDocument): XmlElement | null {
  for (const node of doc.children) {
    if (node.type === "element") return node;
  }
  return null;
}

export function detectEol(source: string): "\r\n" | "\n" {
  const index = source.indexOf("\n");
  return index > 0 && source[index - 1] === "\r" ? "\r\n" : "\n";
}

export function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}
