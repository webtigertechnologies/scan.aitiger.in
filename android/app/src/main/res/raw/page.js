// Runs before the site's own scripts, on the site only. A web view cannot save or share files that a page makes
// itself (the QR code, the selfie), so they are handed to the app.
(() => {
  const app = window.AitigerApp;
  if (!app || window !== window.top) return;
  const blobs = new Map();
  const { createObjectURL, revokeObjectURL } = URL;
  URL.createObjectURL = (o) => { const u = createObjectURL.call(URL, o); if (o instanceof Blob) blobs.set(u, o); return u; };
  URL.revokeObjectURL = (u) => { blobs.delete(u); revokeObjectURL.call(URL, u); };
  const send = (what, blob, name) => new Promise((done, fail) => {
    const r = new FileReader();
    r.onerror = () => fail(r.error);
    r.onload = () => { app.postMessage(JSON.stringify({ do: what, name: name || "file", type: blob.type, data: String(r.result).split(",")[1] || "" })); done(); };
    r.readAsDataURL(blob);
  });
  const { click } = HTMLAnchorElement.prototype;
  HTMLAnchorElement.prototype.click = function () {
    const b = this.hasAttribute("download") && blobs.get(this.href);
    if (b) send("save", b, this.download); else click.call(this);
  };
  if (!navigator.share) {
    navigator.canShare = (d) => d?.files?.length === 1;
    navigator.share = (d) => navigator.canShare(d) ? send("share", d.files[0], d.files[0].name) : Promise.reject(new TypeError("Only one file can be shared"));
  }
})();
