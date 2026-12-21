import { requireAccess, showApp } from "./atlas-access.mjs";

await requireAccess("Study Atlas");
// The classic script owns globals used by study-cloud-ui. Start both only
// after authentication, preserving the original initialization order.
const markup = document.getElementById("study-content");
document.body.append(markup.content);
markup.remove();
const source = document.getElementById("study-main");
const main = document.createElement("script");
main.textContent = source.textContent;
source.replaceWith(main);
showApp();
await import("./study-cloud-ui.mjs");
