/* 用語の意味を、そばに出す */
const tip = document.getElementById("tip");
const TIP_GAP = 6;

export function watchTerms() {
  document.addEventListener("mouseover", followTerm);
  document.addEventListener("focusin", followTerm);
  document.addEventListener("scroll", hideTip, true);
}

export function hideTip() {
  tip.hidden = true;
}

function followTerm({ target }) {
  const term = target.closest?.(".term");
  if (term) showTip(term);
  else hideTip();
}

/* 下に入らなければ、上に出す */
function showTip(term) {
  tip.textContent = term.dataset.tip;
  tip.hidden = false;
  const around = term.getBoundingClientRect();
  const isRoomBelow = around.bottom + TIP_GAP + tip.offsetHeight < innerHeight;
  tip.style.left = `${Math.max(TIP_GAP, Math.min(around.left, innerWidth - tip.offsetWidth - TIP_GAP))}px`;
  tip.style.top = `${isRoomBelow ? around.bottom + TIP_GAP : around.top - tip.offsetHeight - TIP_GAP}px`;
}
