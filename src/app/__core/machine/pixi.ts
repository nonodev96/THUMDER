// PixiJS for the canvases of THUMDER: they import it from here, so Pixi is loaded with their views (REN-02)
import * as PIXI from "pixi.js";
// Without new Function: the Content Security Policy does not allow eval (SEG-03)
import "pixi.js/unsafe-eval";

export { PIXI };
