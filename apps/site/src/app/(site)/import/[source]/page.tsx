import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { JsonLd } from "@/components/page/json-ld";
import { docMetadata, docSchema } from "@/data/seo";
import { DocArticle } from "@/modules/docs/doc-article";
import { findImportGuide, importGuides } from "@/modules/docs/import-guides";
import { docHref } from "@/modules/docs/pages";
import { renderDoc } from "@/modules/docs/render-doc";

type Props = {
  params: Promise<{ source: string }>;
};

const section = { name: "Import", path: "/import/" };

export function generateStaticParams() {
  return importGuides.map((guide) => ({ source: guide.slug }));
}

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { source } = await params;
  const guide = findImportGuide(source);

  return guide ? docMetadata(guide) : {};
}

export default async function ImportGuidePage({ params }: Props) {
  const { source } = await params;
  const guide = findImportGuide(source);

  if (!guide) {
    notFound();
  }

  const rendered = await renderDoc(guide);
  const index = importGuides.indexOf(guide);
  const previous = importGuides[index - 1];
  const next = importGuides[index + 1];

  return (
    <>
      <JsonLd data={docSchema(guide, { section })} />
      <DocArticle
        page={guide}
        rendered={rendered}
        previous={previous && { title: previous.title, href: docHref(previous) }}
        next={next && { title: next.title, href: docHref(next) }}
      />
    </>
  );
}
