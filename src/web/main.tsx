/** Web entry: styles, initial session + branding requests, render. */
import { render } from "preact";
import "./styles/app.css";
import { App } from "./app";
import { loadBranding } from "./state/branding";
import { loadSession } from "./state/session";

void loadSession();
void loadBranding();

render(<App />, document.getElementById("app")!);
