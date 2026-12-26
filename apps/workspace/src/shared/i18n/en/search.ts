export const search = {
  notADate:
    "“{{name}}” is not a date. Use 2026, 2026-10, 2026-10-07, today or yesterday, with > or < to compare.",
  unknownTag: "No tag named “{{name}}”.",
  unknownPerson: "No person named “{{name}}”.",
  unknownProperty: "No property named “{{name}}”.",
  ambiguousTags: "“{{name}}” matches {{total}} tags ({{labels}}). Rename one to search by name.",
  ambiguousPeople:
    "“{{name}}” matches {{total}} persons ({{labels}}). Rename one to search by name.",
  savedInvalid: "Saved searches are invalid. Restore a verified workspace backup.",
  savedLength: "Search must contain 1-{{max}} characters.",
  savedFull: "Remove a saved search before adding another (limit: {{limit}}).",
} as const;
