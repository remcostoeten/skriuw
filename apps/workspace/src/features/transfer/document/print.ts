import type { ExportBlock } from "./blocks";
import { EXPORT_STYLE, blocksHtml } from "./html";

const PRINT_ID = "skriuw-print";

const PRINT_STYLE = `
#${PRINT_ID}{display:none}
@media print{
html,body{height:auto!important;overflow:visible!important;background:#fff!important}
body>*:not(#${PRINT_ID}){display:none!important}
#${PRINT_ID}{display:block}
#${PRINT_ID} .skriuw-export{max-width:none;padding:0}
}
`;

/**
 * @name printBlocks
 * @description Opens the system print dialog on exported blocks alone, where
 * "Save as PDF" writes the file. The hidden print copy stays until the dialog
 * closes or the next print.
 *
 * @example
 * await printBlocks("Trip notes", blocks);
 */
export async function printBlocks(title: string, blocks: readonly ExportBlock[]): Promise<void> {
  document.getElementById(PRINT_ID)?.remove();
  const container = document.createElement("div");
  container.id = PRINT_ID;
  container.innerHTML = `<style>${EXPORT_STYLE}${PRINT_STYLE}</style><article class="skriuw-export">${blocksHtml(blocks)}</article>`;
  document.body.append(container);
  await Promise.allSettled([...container.querySelectorAll("img")].map((image) => image.decode()));
  const previousTitle = document.title;
  // The print dialog proposes the document title as the file name.
  document.title = title;
  window.addEventListener(
    "afterprint",
    () => {
      container.remove();
      document.title = previousTitle;
    },
    { once: true },
  );
  window.print();
}
