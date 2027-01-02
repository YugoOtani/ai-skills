/* 枠と入力欄で使う、小さな部品 */
const ICONS = {
  trash: "M3 4h10M6 4V2.5h4V4M4.5 4l.5 9.5h6l.5-9.5M7 6.5v5M9 6.5v5",
  check: "M3 8.5l3.5 3.5L13 4.5",
  close: "M4 4l8 8M12 4l-8 8",
};
const CODE = /(`[^`\n]+`)/;

export function paragraph(className, text) {
  const line = document.createElement("p");
  line.className = className;
  line.append(...text.split(CODE).map(inlinePart));
  return line;
}

/* バッククォートで囲んだところは、コードの字にする */
function inlinePart(part) {
  if (!/^`.+`$/.test(part)) return part;
  const code = document.createElement("code");
  code.textContent = part.slice(1, -1);
  return code;
}

export function iconButton(icon, label, onPress) {
  const button = document.createElement("button");
  button.className = "corner";
  button.setAttribute("aria-label", label);
  button.title = label;
  button.innerHTML = `<svg viewBox="0 0 16 16"><path d="${ICONS[icon]}"/></svg>`;
  button.addEventListener("click", onPress);
  return button;
}
