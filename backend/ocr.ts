let busy = false;
export async function offlineOCR(base64: string) {
  if (busy || Deno.env.get("LOCAL_OCR") !== "1") return null;
  busy = true;
  try {
    const cmd = new Deno.Command("node", {
      args: ["local/ocr.cjs"],
      stdin: "piped",
      stdout: "piped",
      stderr: "null",
      clearEnv: true,
      env: {
        SystemRoot: Deno.env.get("SystemRoot") ?? "C:\\Windows",
        PATH: Deno.env.get("PATH") ?? "",
      },
    });
    const child = cmd.spawn();
    const timer = setTimeout(() => {
      try {
        child.kill();
      } catch { /* finished */ }
    }, 18000);
    try {
      const stream = child.stdin.getWriter();
      await stream.write(Uint8Array.from(atob(base64), (c) => c.charCodeAt(0)));
      await stream.close();
      const out = await child.output();
      const text = new TextDecoder().decode(out.stdout).trim().slice(0, 2000);
      return out.success && text ? { ocr: text } : null;
    } finally {
      clearTimeout(timer);
    }
  } catch {
    return null;
  } finally {
    busy = false;
  }
}
