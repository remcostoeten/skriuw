import type { Plugin } from "prettier";
import { t } from "@/shared/i18n/translate";

type Formatter = {
  parser: string;
  plugins: () => Promise<Plugin[]>;
  options?: Readonly<Record<string, unknown>>;
};

async function estree(): Promise<Plugin> {
  return (await import("prettier/plugins/estree")) as Plugin;
}

async function babel(): Promise<Plugin[]> {
  return [(await import("prettier/plugins/babel")) as Plugin, await estree()];
}

async function typescript(): Promise<Plugin[]> {
  return [(await import("prettier/plugins/typescript")) as Plugin, await estree()];
}

async function postcss(): Promise<Plugin[]> {
  return [(await import("prettier/plugins/postcss")) as Plugin];
}

async function html(): Promise<Plugin[]> {
  return [
    (await import("prettier/plugins/html")) as Plugin,
    ...(await postcss()),
    ...(await babel()),
  ];
}

async function markdown(): Promise<Plugin[]> {
  return [(await import("prettier/plugins/markdown")) as Plugin];
}

async function yaml(): Promise<Plugin[]> {
  return [(await import("prettier/plugins/yaml")) as Plugin];
}

async function php(): Promise<Plugin[]> {
  const module = (await import("@prettier/plugin-php")) as Plugin & { default?: Plugin };
  return [module.default ?? module];
}

const FORMATTERS: Readonly<Record<string, Formatter>> = {
  js: { parser: "babel", plugins: babel },
  javascript: { parser: "babel", plugins: babel },
  jsx: { parser: "babel", plugins: babel },
  json: { parser: "json", plugins: babel },
  ts: { parser: "typescript", plugins: typescript },
  typescript: { parser: "typescript", plugins: typescript },
  tsx: { parser: "typescript", plugins: typescript },
  css: { parser: "css", plugins: postcss },
  html: { parser: "html", plugins: html },
  vue: { parser: "vue", plugins: html },
  markdown: { parser: "markdown", plugins: markdown },
  md: { parser: "markdown", plugins: markdown },
  yaml: { parser: "yaml", plugins: yaml },
  yml: { parser: "yaml", plugins: yaml },
  // An explicit version stops the plugin probing composer.json through Node's process and fs, which the webview lacks.
  php: { parser: "php", plugins: php, options: { phpVersion: "8.4" } },
};

function formatterFor(params: string): Formatter | null {
  const language = params.trim().split(/\s+/)[0]?.toLowerCase() ?? "";
  return FORMATTERS[language] ?? null;
}

/**
 * @name canFormatCode
 * @description Whether the formatter knows the language of a code block's
 * fence info string.
 *
 * @example
 * const formattable = canFormatCode("php");
 */
export function canFormatCode(params: string): boolean {
  return formatterFor(params) !== null;
}

/**
 * @name formatCode
 * @description Formats code in the given fence language with Prettier, loading
 * the parser for that language on first use. PHP snippets without an opening
 * `<?php` tag are formatted as PHP code, not as inline HTML. Rejects when the
 * language is unsupported or the code does not parse.
 *
 * @example
 * const formatted = await formatCode("ts", "const a={b:1}");
 */
export async function formatCode(params: string, code: string): Promise<string> {
  const formatter = formatterFor(params);
  if (!formatter) throw new Error(t("editor.noFormatter", { language: params }));
  const [{ format }, plugins] = await Promise.all([
    import("prettier/standalone"),
    formatter.plugins(),
  ]);
  const wrapPhp = formatter.parser === "php" && !/^\s*<\?php/.test(code);
  const source = wrapPhp ? `<?php\n${code}` : code;
  const formatted = await format(source, {
    ...formatter.options,
    parser: formatter.parser,
    plugins,
  });
  const result = wrapPhp ? formatted.replace(/^<\?php\s*/, "") : formatted;
  return result.replace(/\n+$/, "");
}

/**
 * @name mapOffsetAcrossFormat
 * @description Finds the offset in formatted code that sits after the same
 * number of non-whitespace characters as `offset` in the source, so the caret
 * keeps its place in the code when only whitespace moved.
 *
 * @example
 * const caret = mapOffsetAcrossFormat("a=1", "a = 1", 2);
 */
export function mapOffsetAcrossFormat(source: string, formatted: string, offset: number): number {
  let remaining = 0;
  for (let index = 0; index < Math.min(offset, source.length); index += 1) {
    if (!/\s/.test(source[index] ?? "")) remaining += 1;
  }
  if (remaining === 0) return 0;
  for (let index = 0; index < formatted.length; index += 1) {
    if (/\s/.test(formatted[index] ?? "")) continue;
    remaining -= 1;
    if (remaining === 0) return index + 1;
  }
  return formatted.length;
}
