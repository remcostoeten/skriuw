import type { ReactNode } from "react";
import Link from "next/link";
import { outlineButton } from "@/components/frame/control";

type Props = {
  title: ReactNode;
  action?: { label: string; href: string };
};

export function SectionHead({ title, action }: Props) {
  return (
    <div className="flex flex-wrap items-end justify-between gap-6">
      <h2 className="max-w-[560px] font-serif text-[30px] leading-[36px] font-normal tracking-[-0.6px] text-balance text-ink-900">
        {title}
      </h2>
      {action ? (
        <Link href={action.href} className={outlineButton}>
          {action.label}
          <span aria-hidden>→</span>
        </Link>
      ) : null}
    </div>
  );
}
