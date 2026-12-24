// Draws the top bar, and the Data page's layers row when <body data-layer="..."> names one.
const layer = document.body.dataset.layer;
const tab = (key, label, icon) =>
  `<div class="layer${layer === key ? " on" : ""}">${icon ? `<svg class="svg"><use href="#i-${icon}"/></svg>` : ""}${label}</div>`;
const layers = layer
  ? `<div class="layers">${tab("cubes", "Cubes", "box")}${tab("models", "Models", "layers")}${tab("staging", "Staging", "brush")}${tab("raw", "Raw tables", "db")}<div class="spacer"></div>${tab("drafts", "Drafts", "")}</div>`
  : "";
document.body.insertAdjacentHTML(
  "afterbegin",
  `<div class="topbar"><div class="bird"><i></i><b></b><em></em></div>
   <div class="search"><svg class="svg"><use href="#i-search"/></svg>Ask dipper or search…</div>
   <div class="navlinks"><span>Home</span><span>Apps</span><span>Conversations</span></div>
   <div class="avatar">MK</div></div>`,
);
document.querySelector(".wrap")?.insertAdjacentHTML("afterbegin", layers);
