/**
 * Runs inside the page through `chrome.scripting.executeScript`, so everything
 * it uses has to be declared inside it.
 *
 * @param {"page" | "selection"} kind
 */
export function extractInPage(kind) {
  const SKIPPED = new Set([
    "aside",
    "button",
    "canvas",
    "dialog",
    "footer",
    "form",
    "iframe",
    "input",
    "nav",
    "noscript",
    "script",
    "select",
    "style",
    "svg",
    "template",
    "textarea",
  ]);
  const BLOCKS =
    "address,article,blockquote,dd,details,div,dl,dt,figcaption,figure,h1,h2,h3,h4,h5,h6,header,hr,li,main,ol,p,pre,section,summary,table,ul";

  function absoluteUrl(value) {
    if (!value || value.startsWith("data:") || value.startsWith("javascript:")) return "";
    try {
      return new URL(value, location.href).href;
    } catch {
      return "";
    }
  }

  function isHidden(element) {
    if (element.hidden || element.getAttribute("aria-hidden") === "true") return true;
    return element.isConnected && getComputedStyle(element).display === "none";
  }

  function image(element) {
    const source =
      absoluteUrl(element.getAttribute("src")) || absoluteUrl(element.getAttribute("data-src"));
    if (!source) return "";
    const alt = (element.getAttribute("alt") ?? "").replace(/[[\]\s]+/g, " ").trim();
    return `![${alt}](${source.replace(/\(/g, "%28").replace(/\)/g, "%29")})`;
  }

  function wrap(tag, element, text) {
    if (tag === "a") {
      const href = absoluteUrl(element.getAttribute("href"));
      return href ? `[${text}](${href.replace(/\(/g, "%28").replace(/\)/g, "%29")})` : text;
    }
    if (tag === "strong" || tag === "b") return `**${text}**`;
    if (tag === "em" || tag === "i") return `*${text}*`;
    if (tag === "s" || tag === "del") return `~~${text}~~`;
    if (tag === "code") return `\`${text}\``;
    return text;
  }

  function inline(node) {
    if (node.nodeType === Node.TEXT_NODE) return (node.textContent ?? "").replace(/\s+/g, " ");
    if (!(node instanceof Element)) return "";
    const tag = node.tagName.toLowerCase();
    if (SKIPPED.has(tag) || isHidden(node)) return "";
    if (tag === "br") return "\n";
    if (tag === "img") return image(node);
    const text = Array.from(node.childNodes, inline).join("");
    const core = text.trim();
    if (!core) return text ? " " : "";
    const before = /^\s/.test(text) ? " " : "";
    const after = /\s$/.test(text) ? " " : "";
    return `${before}${wrap(tag, node, core)}${after}`;
  }

  function isBlock(node) {
    return node instanceof Element && (node.matches(BLOCKS) || node.querySelector(BLOCKS) !== null);
  }

  function blocks(element) {
    const output = [];
    let run = "";
    function flush() {
      const text = run
        .split("\n")
        .map((line) => line.trim())
        .join("\n")
        .trim();
      if (text) output.push(text);
      run = "";
    }
    for (const child of element.childNodes) {
      if (isBlock(child)) {
        flush();
        output.push(...block(child));
      } else {
        run += inline(child);
      }
    }
    flush();
    return output;
  }

  function list(element, ordered) {
    const lines = [];
    let number = 0;
    for (const item of element.children) {
      if (item.tagName.toLowerCase() !== "li" || isHidden(item)) continue;
      const parts = blocks(item);
      if (parts.length === 0) continue;
      number += 1;
      const marker = ordered ? `${number}. ` : "- ";
      const indent = " ".repeat(marker.length);
      lines.push(`${marker}${parts.join("\n").split("\n").join(`\n${indent}`)}`);
    }
    return lines.length > 0 ? [lines.join("\n")] : [];
  }

  function table(element) {
    const rows = Array.from(element.querySelectorAll("tr"), (row) =>
      Array.from(row.children, (cell) =>
        inline(cell).replace(/\s+/g, " ").replace(/\|/g, "\\|").trim(),
      ),
    ).filter((row) => row.some(Boolean));
    if (rows.length === 0) return [];
    const width = Math.max(...rows.map((row) => row.length));
    function line(row) {
      return `| ${Array.from({ length: width }, (_, index) => row[index] ?? "").join(" | ")} |`;
    }
    const [header, ...body] = rows;
    return [
      [line(header), `| ${Array(width).fill("---").join(" | ")} |`, ...body.map(line)].join("\n"),
    ];
  }

  function block(element) {
    const tag = element.tagName.toLowerCase();
    if (SKIPPED.has(tag) || isHidden(element)) return [];
    const heading = /^h([1-6])$/.exec(tag);
    if (heading) {
      const text = inline(element).replace(/\s+/g, " ").trim();
      return text ? [`${"#".repeat(Number(heading[1]))} ${text}`] : [];
    }
    if (tag === "pre") {
      const code = (element.textContent ?? "").replace(/\s+$/, "");
      const fence = code.includes("```") ? "````" : "```";
      return code.trim() ? [`${fence}\n${code}\n${fence}`] : [];
    }
    if (tag === "blockquote") {
      const quoted = blocks(element).join("\n\n");
      return quoted ? [quoted.replace(/^/gm, "> ")] : [];
    }
    if (tag === "ul" || tag === "ol") return list(element, tag === "ol");
    if (tag === "table") return table(element);
    if (tag === "hr") return ["---"];
    return blocks(element);
  }

  function toMarkdown(root) {
    return blocks(root).join("\n\n").trim();
  }

  function mainElement() {
    for (const selector of ["article", "main", "[role='main']"]) {
      const found = document.querySelectorAll(selector);
      if (found.length === 1 && (found[0].textContent ?? "").trim().length > 500) return found[0];
    }
    return document.body;
  }

  function meta(selector) {
    return document.querySelector(selector)?.getAttribute("content")?.trim() ?? "";
  }

  const title = meta('meta[property="og:title"]') || document.title;
  const page = { url: location.href, title, tags: [] };

  if (kind === "selection") {
    const selection = window.getSelection();
    const container = document.createElement("div");
    for (let index = 0; index < (selection?.rangeCount ?? 0); index += 1) {
      container.appendChild(selection.getRangeAt(index).cloneContents());
    }
    return { ...page, markdown: toMarkdown(container) };
  }

  return { ...page, markdown: toMarkdown(mainElement()) };
}
