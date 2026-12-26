import type { graph as english } from "../en/graph";
import type { Translation } from "../translate";

export const graph: Translation<typeof english> = {
  linkSuffix: { one: "koppeling", other: "koppelingen" },
  title: "Grafiek",
  layingOut: "Grafiek wordt opgebouwd",
  itemCount: { one: "{{count}} item", other: "{{count}} items" },
  linkCount: { one: "{{count}} koppeling", other: "{{count}} koppelingen" },
  tagsAndPeople: "Tags en personen",
  refresh: "Vernieuwen",
  itemsInGraph: "Items in de grafiek",
  filterItems: "Items filteren",
  filterItemsInGraph: "Items in de grafiek filteren",
  noMatches: "Geen resultaten.",
  canvasLabel:
    "Grafiek van de werkruimte. Pijltjestoetsen verschuiven, plus en min zoomen, nul herstelt. Met de lijst ernaast open je items.",
  untitled: "Naamloos",
  showingMostConnected: "De {{shown}} meest verbonden van {{total}} items worden getoond.",
  linksNotDrawn: {
    one: "{{count}} koppeling is niet getekend.",
    other: "{{count}} koppelingen zijn niet getekend.",
  },
};
