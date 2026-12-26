"use strict";
// Schließt den Zugang mit dem Code hinter dem # auf und gibt an die Gastseite weiter. Ohne den Code ist der Inhalt unlesbar.
const S = "oDdvHiH8YCi2QBvYRs0Ihw==", I = "dUFrAIOuuP7Z/8RK", D = "ghSlgW1bhDxlteCAU/SiahyoyhSHcDGl4cPRnOdqDCA5wUjxLuj+TC0hNbEzZB5p0zxnNU40tlHzJRTJ24och0HebjL1polm/QwrvPXqvX6U9xlIQgZjqZhyWbKsjYABPvEQyYx3xhz6JHXfQ054QudYTe2zGTIaLIp1RTleX2zXpJ3VCC7xUq25CQfimodRwiGfeHj2Nc1ndzw57l7LviNfEnqOnQqASrl/hg5/uMOeBndybmjCVKxmFvAyKQrs4cOIyYa1Xv7HnyNlIdoKSrkLcb+i23OOkyyTA+ZgDzVxstbWaNjIVFdOQvogQWOksHkPddYwTDZYM4hDGTXOI1f3PPP++81jCIAiv3gusMSCyjqQrafi6pFWTkHQ1Kod9Wol/Eppnx7ccnOZ4KfqvGQpAWi5wq6pDLeN/+d3T/Z53BzRhUIbh28FSNZhZ+GHolBcn8JJr22xUe+5ScSnGW1f3jHnY0dZF2L1ANHS+0fSrer6uxtKMws9Mul0YiuuNwXPIShwhTO2Npo3b7qYQao38jYup0wCEg991HZakkzs4zgQOWWW+03nlkG16i5H5c6jXtNI865sHvg6BlT9X9s7WPYp";
const roh = t => Uint8Array.from(atob(t), z => z.charCodeAt(0));
async function auf() {
  try {
    const code = location.hash.slice(1).replace(/[^0-9A-Za-z]/g, "");
    if (!code) throw 0;
    const k0 = await crypto.subtle.importKey("raw", new TextEncoder().encode(code), "PBKDF2", false, ["deriveKey"]);
    const k = await crypto.subtle.deriveKey({ name: "PBKDF2", hash: "SHA-256", salt: roh(S), iterations: 300000 }, k0, { name: "AES-GCM", length: 256 }, false, ["decrypt"]);
    const t = await crypto.subtle.decrypt({ name: "AES-GCM", iv: roh(I) }, k, roh(D));
    location.replace("../#" + new TextDecoder().decode(t));
  } catch (e) { document.getElementById("moment").hidden = true; document.getElementById("kaputt").hidden = false; }
}
window.addEventListener("hashchange", () => location.reload());
auf();
