"use client";

import { useRouter } from "next/navigation";

/** Opens the workbench with a packed network: in a new tab when the calculator is inside the page of somebody else. */
export function useWorkbench(): (packed: string) => void {
  const router = useRouter();
  return (packed) => {
    const address = `/engineer/grid#${packed}`;
    if (window.location.pathname.startsWith("/embed/")) window.open(address, "_blank", "noopener");
    else router.push(address);
  };
}
