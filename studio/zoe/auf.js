"use strict";
// Schließt den Zugang mit dem Code hinter dem # auf und gibt an die Gastseite weiter. Ohne den Code ist der Inhalt unlesbar.
const S = "t9u58PFwy0flmzj8UBztTw==", I = "HOD2ZnZXXQ1Dg2tc", D = "k5ViOgdtJrU816Zd1l20xuir+LFAS6LZFYqB2Ma7ftcG7eCRLQ4NB/6RbS36PnHASd9gi3+rWctzv2WXwz+RFHD7HDjhJhxQYi6kzl5MXYw/VAy0q2cAdLG1ZITlBvu6kNILDdmMqh/b/xLg6pEcZgZQUJhrOhAhd0OWSdDO1FYcZo5xFc6JybvpcMRtBfwn8eaJ2PWGAm+Fk9T4gXjC6Zi80lM9RZTfc+AhHIYP1BPbcqk2tkN1XvxioowxY/b7YUevRTM3jGOFzsTx8P1N/73PYrtkW0Vc0gBssZ7FfVUotGuxPCugj7/yqmM/ya+A6Zl6EHEy4CxO3TK+crEWWWE6QT43pMUJSAkQtedKmhpv8k8fQS2kAGpsyCYrPyKAPzRuFxaxLgu2Mv6LRPqZ3Y1zY2kIzUYowF5YFOR7ISbTy8ehuxyiwCKzIbWyooslvfOtgopUYoytHgLhHhtl4u65JTT1732kUG91spgVujVR7pTFlXHmNMl4r5+5OjxtSJupY1EvPJRcBDAH2qUDitjtZp2bDkkyfeL2Zj24bXCU0g7nMgdwgqQYGMLB4MRCUVvODO6jDojxfSNGEGgTW8w=";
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
