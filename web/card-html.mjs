export function renderCardHTML(card, side, mediaURLs) {
  if (!card[side + "_html"]) {
    const text = document.createElement("span");
    text.textContent = card[side] || "（テキストなし）";
    return text.innerHTML;
  }
  const template = document.createElement("template");
  template.innerHTML = card[side + "_html"];
  const allowed = new Set(
    "P DIV SPAN BR HR STRONG B EM I U S SUB SUP UL OL LI TABLE THEAD TBODY TR TH TD H1 H2 H3 H4 BLOCKQUOTE PRE CODE IMG".split(
      " ",
    ),
  );
  const mathTags = "math mrow mi mn mo mtext mspace mfrac msqrt mroot msub msup msubsup munder mover munderover mtable mtr mtd semantics".split(" ");
  for (const node of [...template.content.querySelectorAll("*")]) {
    const math = node.namespaceURI === "http://www.w3.org/1998/Math/MathML" && mathTags.includes(node.localName);
    if (!allowed.has(node.tagName) && !math) {
      node.replaceWith(document.createTextNode(node.textContent));
      continue;
    }
    const src = node.getAttribute("src");
    const alt = node.getAttribute("alt");
    for (const attribute of [...node.attributes])
      node.removeAttribute(attribute.name);
    if (node.tagName === "IMG") {
      if (!/^\.\/api\/media\/[a-f0-9]{64}$/.test(src || "")) {
        node.remove();
        continue;
      }
      node.dataset.mediaKey = src.slice(-64);
      const imageURL = mediaURLs.get(src.slice(-64));
      if (!imageURL && !mediaURLs.loadImage) {
        node.replaceWith(document.createTextNode("［画像未取得］"));
        continue;
      }
      if (imageURL) node.setAttribute("src", imageURL);
      else node.dataset.mediaId = src.slice(-64);
      node.setAttribute("alt", alt || "カードの図");
      node.setAttribute("loading", "lazy");
    }
  }
  return template.innerHTML;
}

