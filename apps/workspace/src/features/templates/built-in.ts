import type { NoteTemplate } from "./model";
import { t } from "@/shared/i18n/translate";

function isoDate(at: number): string {
  const date = new Date(at);
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${date.getFullYear()}-${month}-${day}`;
}

function longDate(at: number): string {
  return new Intl.DateTimeFormat("en-US", {
    weekday: "long",
    month: "long",
    day: "numeric",
    year: "numeric",
  }).format(new Date(at));
}

function isoWeekStamp(at: number): string {
  const date = new Date(at);
  const target = new Date(Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()));
  const weekday = target.getUTCDay() || 7;
  target.setUTCDate(target.getUTCDate() + 4 - weekday);
  const yearStart = Date.UTC(target.getUTCFullYear(), 0, 1);
  const week = Math.ceil(((target.getTime() - yearStart) / 86400000 + 1) / 7);
  return `${target.getUTCFullYear()}-W${String(week).padStart(2, "0")}`;
}

export const NOTE_TEMPLATES: readonly NoteTemplate[] = [
  {
    id: "blank",
    get name() {
      return t("templates.blankName");
    },
    get description() {
      return t("templates.blankDescription");
    },
    propertyTemplateId: null,
    buildMarkdown: () => "# Untitled\n\n",
  },
  {
    id: "daily",
    get name() {
      return t("templates.dailyName");
    },
    get description() {
      return t("templates.dailyDescription");
    },
    propertyTemplateId: null,
    buildMarkdown: (at) => `# ${longDate(at)}

## Focus

- ...

## Tasks

- [ ] ...

## Notes

`,
  },
  {
    id: "meeting",
    get name() {
      return t("templates.meetingName");
    },
    get description() {
      return t("templates.meetingDescription");
    },
    propertyTemplateId: "meeting",
    buildMarkdown: (at) => `# Meeting ${isoDate(at)}

## Agenda

- ...

## Notes

## Action items

- [ ] ...
`,
  },
  {
    id: "project",
    get name() {
      return t("templates.projectName");
    },
    get description() {
      return t("templates.projectDescription");
    },
    propertyTemplateId: "project",
    buildMarkdown: () => `# Project

## Overview

## Goals

- ...

## Tasks

- [ ] ...

## Links

`,
  },
  {
    id: "todo",
    get name() {
      return t("templates.todoName");
    },
    get description() {
      return t("templates.todoDescription");
    },
    propertyTemplateId: null,
    buildMarkdown: () => `# To-do

- [ ] ...
- [ ] ...
- [ ] ...
`,
  },
  {
    id: "weekly-review",
    get name() {
      return t("templates.weeklyReviewName");
    },
    get description() {
      return t("templates.weeklyReviewDescription");
    },
    propertyTemplateId: null,
    buildMarkdown: (at) => `# Weekly review ${isoWeekStamp(at)}

## Wins

- ...

## Blockers

- ...

## Next week

- ...
`,
  },
  {
    id: "daily-reflection",
    get name() {
      return t("templates.dailyReflectionName");
    },
    get description() {
      return t("templates.dailyReflectionDescription");
    },
    propertyTemplateId: null,
    buildMarkdown: (at) => `# ${longDate(at)}

## What went well?

## What was hard?

## What do I want to do differently tomorrow?

`,
  },
  {
    id: "journal-prompts",
    get name() {
      return t("templates.journalPromptsName");
    },
    get description() {
      return t("templates.journalPromptsDescription");
    },
    propertyTemplateId: null,
    buildMarkdown: (at) => `# ${longDate(at)}

## What is on my mind right now?

## What am I grateful for today?

## What am I avoiding, and why?

`,
  },
  {
    id: "idea",
    get name() {
      return t("templates.ideaName");
    },
    get description() {
      return t("templates.ideaDescription");
    },
    propertyTemplateId: "idea",
    buildMarkdown: () => `# Idea

## What

## Why now

## Next steps

- [ ] ...
`,
  },
  {
    id: "reading",
    get name() {
      return t("templates.readingName");
    },
    get description() {
      return t("templates.readingDescription");
    },
    propertyTemplateId: "reading",
    buildMarkdown: () => `# Reading notes

## Summary

## Highlights

- ...

## Takeaways

- ...
`,
  },
];

export function noteTemplate(id: string): NoteTemplate | null {
  return NOTE_TEMPLATES.find((template) => template.id === id) ?? null;
}
