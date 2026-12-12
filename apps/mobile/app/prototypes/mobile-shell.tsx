import { Redirect } from "expo-router";
import { lazy, Suspense } from "react";

const Harness =
  process.env.NODE_ENV === "production"
    ? null
    : lazy(async () => ({
        default: (await import("@/prototypes/mobile-shell/harness")).Harness,
      }));

export default function MobileShellPrototypeRoute() {
  if (Harness === null) return <Redirect href="/" />;
  return (
    <Suspense fallback={null}>
      <Harness />
    </Suspense>
  );
}
