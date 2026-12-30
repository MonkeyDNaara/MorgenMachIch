/**
 * jsdom has no modal dialogs; these stand-ins open, close and fire "close" like the browser
 * does. Focus trap, inert and Escape are the browser's job. Call in `beforeAll`.
 */
export function stubModalDialogs() {
  HTMLDialogElement.prototype.showModal = function (this: HTMLDialogElement) {
    this.setAttribute("open", "");
  };
  HTMLDialogElement.prototype.close = function (this: HTMLDialogElement) {
    if (!this.hasAttribute("open")) return;
    this.removeAttribute("open");
    this.dispatchEvent(new Event("close"));
  };
}
