import { useEffect, useState } from "react";

export function currentHashRoute(): string {
  const value = globalThis.location.hash.slice(1);
  return value.startsWith("/") ? value : "/";
}

export function useHashRoute(): string {
  const [route, setRoute] = useState(currentHashRoute);
  useEffect(() => {
    const update = () => setRoute(currentHashRoute());
    globalThis.addEventListener("hashchange", update);
    return () => globalThis.removeEventListener("hashchange", update);
  }, []);
  return route;
}

export function navigate(path: string): void {
  globalThis.location.hash = path;
}
