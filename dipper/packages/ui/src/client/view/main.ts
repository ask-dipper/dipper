import "../styles.css";
import { startView } from "./view.tsx";

const view = document.getElementById("view");
if (view !== null) {
  startView(view);
}
