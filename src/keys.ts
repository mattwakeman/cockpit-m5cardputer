/*
 * SPDX-License-Identifier: LGPL-2.1-or-later
 */

/* Browser KeyboardEvent.code to Linux key code (linux/input-event-codes.h) */
const row = (first: number, ...codes: string[]) => codes.map((code, i) => [code, first + i] as const);

export const KEY_CODES: ReadonlyMap<string, number> = new Map([
    ...row(1, "Escape", "Digit1", "Digit2", "Digit3", "Digit4", "Digit5", "Digit6", "Digit7", "Digit8", "Digit9",
           "Digit0", "Minus", "Equal", "Backspace", "Tab"),
    ...row(16, "KeyQ", "KeyW", "KeyE", "KeyR", "KeyT", "KeyY", "KeyU", "KeyI", "KeyO", "KeyP",
           "BracketLeft", "BracketRight", "Enter", "ControlLeft"),
    ...row(30, "KeyA", "KeyS", "KeyD", "KeyF", "KeyG", "KeyH", "KeyJ", "KeyK", "KeyL",
           "Semicolon", "Quote", "Backquote", "ShiftLeft", "Backslash"),
    ...row(44, "KeyZ", "KeyX", "KeyC", "KeyV", "KeyB", "KeyN", "KeyM", "Comma", "Period", "Slash", "ShiftRight"),
    ...row(56, "AltLeft", "Space", "CapsLock"),
    ...row(59, "F1", "F2", "F3", "F4", "F5", "F6", "F7", "F8", "F9", "F10"),
    ...row(102, "Home", "ArrowUp", "PageUp", "ArrowLeft", "ArrowRight", "End", "ArrowDown", "PageDown",
           "Insert", "Delete"),
    ["NumpadEnter", 28], ["ControlRight", 97], ["AltRight", 100],
]);
