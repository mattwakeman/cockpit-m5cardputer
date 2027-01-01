/*
 * SPDX-License-Identifier: LGPL-2.1-or-later
 */

import cockpit from 'cockpit';
import * as python from 'python';

import appsScript from './helpers/apps.py';
import cameraScript from './helpers/camera.py';
import screenScript from './helpers/screen.py';
import sensorsScript from './helpers/sensors.py';
import storeScript from './helpers/store.py';
import probeScript from '../test/device/probe.sh';

const _ = cockpit.gettext;

export interface InstalledApp {
    id: string;
    name: string;
    comment: string;
    terminal: boolean;
    icon: string | null;
    package: string | null;
    version: string | null;
    removable: boolean;
}

export interface StoreApp {
    package: string;
    title: string;
    summary: string;
    description: string;
    categories: string[];
    author: string;
    license: string;
    version: string;
    size: number;
    url: string;
    sha256: string;
    icon: string | null;
    screenshots: string[];
    permissions: string[];
    installed: string | null;
    update: boolean;
}

export interface InstallProgress {
    step: "download" | "refresh" | "dependencies" | "install";
    percent: number | null;
}

type Vector = [number, number, number] | null;

export interface Reading {
    battery: {
        percent: number | null;
        status: string | null;
        volts: number | null;
        milliamps: number | null;
        celsius: number | null;
    } | null;
    cpu: number | null;
    acceleration?: Vector;
    rotation?: Vector;
    magnetic?: Vector;
}

export function errorText(error: unknown): string {
    const { problem, message } = error as { problem?: string | null, message?: string };
    if (problem === "access-denied" || problem === "not-authorized")
        return _("Turn on administrative access to do this.");
    return message?.trim() || problem || _("Something went wrong.");
}

/* Calls back with each complete line of a text stream */
function byLine(callback: (line: string) => void) {
    let rest = "";
    return (data: string) => {
        const lines = (rest + data).split("\n");
        rest = lines.pop() ?? "";
        lines.forEach(callback);
    };
}

export const listApps = async (): Promise<{ apps: InstalledApp[], running: string | null }> =>
    JSON.parse(await python.spawn(appsScript, ["list"], { err: "message" }));

export const launchApp = (id: string) => python.spawn(appsScript, ["launch", id], { err: "message" });

export const stopApp = () => python.spawn(appsScript, ["stop"], { err: "message" });

/* Everything that removing a package would remove */
export const planRemoval = async (name: string): Promise<string[]> =>
    JSON.parse(await python.spawn(appsScript, ["plan", name], { err: "message" }));

export const removeApp = (name: string, plan: string[]) =>
    python.spawn(appsScript, ["remove", name, ...plan], { err: "message", superuser: "require" });

export const listStore = async (): Promise<StoreApp[]> =>
    JSON.parse(await python.spawn(storeScript, ["list"], { err: "message" }));

export const installApp = (app: StoreApp, onProgress: (progress: InstallProgress) => void) =>
    python.spawn(storeScript, ["install", app.package, app.url, app.sha256], { err: "message", superuser: "require" })
            .stream(byLine(line => onProgress(JSON.parse(line))));

export const watchSensors = (onReading: (reading: Reading) => void) =>
    python.spawn(sensorsScript, [], { err: "message" })
            .stream(byLine(line => onReading(JSON.parse(line))));

export const runProbe = () => cockpit.spawn(["bash", "-c", probeScript], { err: "message" });

/* Collects binary chunks, and hands them out as one contiguous array */
class ByteQueue {
    private chunks: Uint8Array[] = [];
    length = 0;

    push(chunk: Uint8Array) {
        this.chunks.push(chunk);
        this.length += chunk.length;
    }

    peek(): Uint8Array {
        if (this.chunks.length !== 1) {
            const joined = new Uint8Array(this.length);
            let offset = 0;
            for (const chunk of this.chunks) {
                joined.set(chunk, offset);
                offset += chunk.length;
            }
            this.chunks = [joined];
        }
        return this.chunks[0];
    }

    take(count: number): Uint8Array {
        const all = this.peek();
        this.chunks = [all.subarray(count)];
        this.length -= count;
        return all.subarray(0, count);
    }
}

export interface ScreenBand {
    width: number;
    height: number;
    firstRow: number;
    pixels: Uint8ClampedArray<ArrayBuffer>; // RGBA
}

/* Converts RGB565 or XRGB8888 pixels to what a canvas takes */
export function toRGBA(data: Uint8Array, bitsPerPixel: number): Uint8ClampedArray<ArrayBuffer> {
    const size = bitsPerPixel / 8;
    const count = data.length / size;
    const out = new Uint8ClampedArray(count * 4);
    for (let i = 0; i < count; i++) {
        if (size === 2) {
            const value = data[i * 2] | data[i * 2 + 1] << 8;
            out[i * 4] = (value >> 11) * 255 / 31;
            out[i * 4 + 1] = (value >> 5 & 63) * 255 / 63;
            out[i * 4 + 2] = (value & 31) * 255 / 31;
        } else {
            out[i * 4] = data[i * 4 + 2];
            out[i * 4 + 1] = data[i * 4 + 1];
            out[i * 4 + 2] = data[i * 4];
        }
        out[i * 4 + 3] = 255;
    }
    return out;
}

/* The message format is described in helpers/screen.py */
const HEADER_SIZE = 12;

export function openScreen(onBand: (band: ScreenBand) => void, onProblem: (text: string) => void) {
    const queue = new ByteQueue();
    const process = cockpit.spawn(["python3", "-c", screenScript], { binary: true, err: "message" });

    process.stream(chunk => {
        queue.push(chunk);
        while (queue.length >= HEADER_SIZE) {
            const head = queue.peek();
            const view = new DataView(head.buffer, head.byteOffset, HEADER_SIZE);
            const [a, height, firstRow, rows, bitsPerPixel] = [2, 4, 6, 8, 10].map(at => view.getUint16(at, true));
            const isPicture = view.getUint8(0) === 1;
            const size = isPicture ? a * rows * bitsPerPixel / 8 : a;
            if (queue.length < HEADER_SIZE + size)
                break;
            const payload = queue.take(HEADER_SIZE + size).subarray(HEADER_SIZE);
            if (isPicture)
                onBand({ width: a, height, firstRow, pixels: toRGBA(payload, bitsPerPixel) });
            else
                onProblem(new TextDecoder().decode(payload));
        }
    });

    return {
        process,
        sendKey: (code: number, down: boolean) =>
            process.input(new Uint8Array([code & 255, code >> 8, down ? 1 : 0]), true),
        close: () => process.close("terminated"),
    };
}

/* Index just after the first JPEG end marker, or -1. Inside the image data an
 * FF byte is always followed by 00 or a restart marker, so this is reliable. */
function endOfJpeg(data: Uint8Array, from: number): number {
    for (let i = data.indexOf(0xff, from); i >= 0 && i + 1 < data.length; i = data.indexOf(0xff, i + 1)) {
        if (data[i + 1] === 0xd9)
            return i + 2;
    }
    return -1;
}

export function openCamera(onPicture: (jpeg: Uint8Array<ArrayBuffer>) => void) {
    const queue = new ByteQueue();
    let searched = 0;
    // the camera is mounted upside down
    const process = cockpit.spawn(
        ["python3", "-c", cameraScript, "rpicam-vid", "--timeout", "0", "--nopreview", "--verbose", "0", "--codec", "mjpeg",
            "--width", "640", "--height", "480", "--framerate", "15", "--quality", "75",
            "--rotation", "180", "--flush", "--output", "-"],
        { binary: true, err: "message", environ: ["LIBCAMERA_LOG_LEVELS=*:ERROR"] });

    process.stream(chunk => {
        queue.push(chunk);
        let end;
        while ((end = endOfJpeg(queue.peek(), searched)) >= 0) {
            onPicture(queue.take(end).slice());
            searched = 0;
        }
        searched = Math.max(0, queue.length - 1);
    });

    return { process, close: () => process.close("terminated") };
}
