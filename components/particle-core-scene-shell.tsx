"use client";

import dynamic from "next/dynamic";

const ParticleCoreScene = dynamic(
  () =>
    import("@/components/particle-core-scene").then(
      (mod) => mod.ParticleCoreScene
    ),
  {
    ssr: false,
    loading: () => <div className="fixed inset-0 bg-black" />
  }
);

export function ParticleCoreSceneShell() {
  return <ParticleCoreScene />;
}
