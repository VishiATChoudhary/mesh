import { boot } from "../lib/boot";
import { App } from "./app/App";
import "../blocks/slide-confirm/SlideConfirm.css";
import "../blocks/rolling-counter/RollingNumber.css";
import "../blocks/liq-toggle/LiquidLevel.css";
import "../blocks/magnet-select/MagneticSelect.css";
import "../blocks/step-player/StepTrack.css";
import "./app/app.css";

/* The dashboard: /app, and the invitation pages /invite/<id> and /app?invite=<id>, which the hub serves as this page. */
boot(<App />);
