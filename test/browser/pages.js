/*
 * SPDX-License-Identifier: LGPL-2.1-or-later
 *
 * Uses each page like a person would. Started by run.py. The steps build on
 * each other, so the first failure ends the test.
 */

import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import process from 'node:process';
import { setTimeout as sleep } from 'node:timers/promises';

import { chromium } from 'playwright-core';

const [,, url, root, store] = process.argv;
const APPS = "/usr/share/APPLaunch/applications";

const browser = await chromium.launch({ executablePath: process.env.CHROMIUM || "/usr/bin/chromium" });
const page = await browser.newPage({ permissions: ["clipboard-read", "clipboard-write"] });
page.setDefaultTimeout(15000);
const pageErrors = [];
page.on("pageerror", error => pageErrors.push(error.message));

let frame;
const button = name => frame.getByRole("button", { name, exact: true });
const text = value => frame.getByText(value, { exact: true });

async function open(label, name) {
    await page.getByRole("navigation").getByRole("link", { name: label, exact: true })
            .click();
    frame = page.frameLocator(`iframe[name$="/m5cardputer/${name}"]`);
}

/* Waits until a condition holds */
async function until(what, condition) {
    for (const end = Date.now() + 15000; Date.now() < end; await sleep(100)) {
        if (await condition())
            return;
    }
    assert.fail("timed out waiting until " + what);
}

/* Whether the "device" runs a program with this text in its command line */
const runs = needle => fs.readdirSync("/proc").some(pid => {
    try {
        return /^\d+$/.test(pid) &&
            fs.readFileSync(`/proc/${pid}/cmdline`, "utf8").includes(needle) &&
            fs.readFileSync(`/proc/${pid}/environ`, "utf8").includes("CP0_ROOT=" + root);
    } catch {
        return false; // it just ended
    }
});
const SCREEN = "Stream the built-in";
const SENSORS = "Print sensor";
const CAMERA = "testsrc2"; // only the live picture

/* Waits until a canvas shows two different pictures */
async function isLive(label) {
    const canvas = frame.getByRole("img", { name: label });
    const pixel = () => canvas.evaluate(c => c.toDataURL());
    const first = await pixel();
    await until(label + " changes", async () => await pixel() !== first);
}

/* Key events that reached the keyboard, as "code:down" */
function keyEvents() {
    const data = fs.readFileSync(root + "/dev/input/event2");
    const events = [];
    for (let i = 0; i < data.length; i += 24) {
        if (data.readUInt16LE(i + 16) === 1)
            events.push(data.readUInt16LE(i + 18) + ":" + data.readInt32LE(i + 20));
    }
    return events.join(" ");
}

/* Presses a button that saves a file */
async function saved(name) {
    const [download] = await Promise.all([page.waitForEvent("download"), button(name).click()]);
    return { name: download.suggestedFilename(), path: await download.path() };
}

/* Format, width, height and number of pictures, after decoding them all */
const probe = path => execFileSync("ffprobe", ["-loglevel", "error", "-count_frames", "-of", "csv=p=0",
    "-show_entries", "stream=codec_name,width,height,nb_read_frames", path], { encoding: "utf8" }).trim();

const installOld = name => execFileSync("dpkg", ["-i", `${store}/${name}.deb`], { stdio: "ignore" });

const steps = {
    "the live view starts only when asked": async () => {
        await button("Start live view").waitFor();
        assert(!runs(SCREEN));
        await button("Start live view").click();
        await isLive("Device screen");
        const picture = await saved("Save screenshot");
        assert.match(picture.name, /^cardputerzero-screen_.*\.png$/);
        assert.equal(probe(picture.path), "png,320,170,1");
    },

    "keys reach the device only after switching that on": async () => {
        const screen = frame.getByRole("img", { name: "Device screen" });
        await screen.click();
        await page.keyboard.press("KeyB");
        await frame.getByText("Control with my keyboard").click();
        await screen.click();
        await page.keyboard.press("KeyA");
        await until("the key arrives", () => keyEvents() === "30:1 30:0");
    },

    "leaving the screen releases held keys and stops the view": async () => {
        await page.keyboard.down("ShiftLeft");
        await until("Shift arrives", () => keyEvents().endsWith("42:1"));
        await open("Apps", "apps");
        await until("the view stops", () => !runs(SCREEN));
        // a second release can come from the helper while it exits
        assert.match(keyEvents(), /^30:1 30:0 42:1 42:0( 42:0)?$/);
        await page.keyboard.up("ShiftLeft");
    },

    "apps start and stop": async () => {
        await text("Demo Game").waitFor();
        await button("Open on device").click();
        await text("Running").waitFor();
        await button("Stop").click();
        await button("Open on device").waitFor();
    },

    "sensors are shown": async () => {
        await open("Sensors", "sensors");
        await text("76 %").waitFor();
        await text("48.3 °C").waitFor();
        await text("90° E").waitFor();
        for (const name of ["Acceleration", "Rotation", "Magnetic field"])
            await frame.getByRole("img", { name }).waitFor();
    },

    "the camera starts only when asked": async () => {
        await open("Camera", "camera");
        await button("Start camera").waitFor();
        assert(!runs(CAMERA));
        await button("Start camera").click();
        await isLive("Live camera picture");
    },

    "a photo can be saved in the chosen size": async () => {
        await frame.getByLabel("Picture size").selectOption("1280 × 960");
        await until("the size changes", () => frame.getByRole("img", { name: "Live camera picture" })
                .evaluate(canvas => canvas.width === 1280)
                .catch(() => false));
        const photo = await saved("Save photo");
        assert.match(photo.name, /^cardputerzero_[-\d]+_[-\d]+\.jpg$/);
        assert.equal(probe(photo.path), "mjpeg,1280,960,1");
    },

    "a time lapse runs without the page and can be saved": async () => {
        await frame.getByLabel("Take a picture every", { exact: true }).fill("0");
        assert(await button("Start time lapse").isDisabled());
        await frame.getByLabel("Take a picture every", { exact: true }).fill("1");
        await frame.getByLabel("For", { exact: true }).fill("3");
        await frame.getByLabel("For: unit").selectOption("seconds");
        await frame.getByText("3 pictures at 1280 × 960").waitFor();
        await button("Start time lapse").click();
        await button("Stop time lapse").waitFor();
        assert(await button("Start camera").isDisabled());
        await open("Apps", "apps");
        await sleep(4000);

        await open("Camera", "camera");
        await frame.getByText(/^3 pictures · /).waitFor();
        const video = await saved("Save video");
        assert.match(video.name, /^timelapse_.*\.avi$/);
        assert.equal(probe(video.path), "mjpeg,1280,960,3");
        const pictures = await saved("Save pictures");
        assert.equal(fs.readFileSync(pictures.path).subarray(0, 2)
                .toString(), "PK");

        await button("Delete").click();
        await frame.getByRole("dialog").getByRole("button", { name: "Delete", exact: true })
                .click();
        await button("Save video").waitFor({ state: "detached" });
    },

    "an app can be installed from the store": async () => {
        await open("App store", "store");
        await button("Details of Test App").click();
        await button("Install").click();
        await text("Installed").waitFor();
        assert(fs.existsSync(APPS + "/testapp.desktop"));
        // apt installed it into the real system, not into the simulated device
        fs.symlinkSync(APPS + "/testapp.desktop", root + APPS + "/testapp.desktop");
    },

    "the store shows what is installed": async () => {
        await button("Installed (1)").click();
        await text("1 app").waitFor();
        await text("Test App").waitFor();
        await button("Updates (0)").click();
        await text("Everything installed from the store is up to date.").waitFor();
    },

    "an old app is offered an update in both places": async () => {
        await open("Apps", "apps");
        await text("Version 2").waitFor(); // it is in the store, so there is no note
        await text("No update source").waitFor(); // for the demo app
        installOld("old");

        await open("App store", "store");
        await button("Updates (1)").click();
        await text("Update available").waitFor();

        await open("Apps", "apps");
        await text("Version 1").waitFor();
        await text("Update to 2").waitFor();
        await button("Update").click();
        await text("Version 2").waitFor();
        await text("Update to 2").waitFor({ state: "detached" });
    },

    "the new app can be removed from the Apps page": async () => {
        await open("Apps", "apps");
        await text("Test App").waitFor();
        await button("Remove").click();
        const dialog = frame.getByRole("dialog");
        await dialog.getByRole("button", { name: "Remove", exact: true }).click();
        await until("the app is gone", () => !fs.existsSync(APPS + "/testapp.desktop"));
        fs.unlinkSync(root + APPS + "/testapp.desktop");
        await dialog.waitFor({ state: "detached" });
    },

    "an app can be removed from the store too": async () => {
        installOld("old");
        await open("App store", "store");
        await button("Installed (1)").click();
        await button("Details of Test App").click();
        await frame.getByRole("dialog").getByRole("button", { name: "Remove", exact: true })
                .click();
        await text("cockpit-m5cardputer-testapp").waitFor();
        await frame.getByRole("dialog").getByRole("button", { name: "Remove", exact: true })
                .click();
        await button("Installed (0)").waitFor();
        assert(!fs.existsSync(APPS + "/testapp.desktop"));
    },

    "all apps can be updated at once, even if one fails": async () => {
        await open("Apps", "apps");
        installOld("old-broken");
        installOld("old");
        await open("App store", "store");
        await button("Update all (2)").click();
        await frame.getByText("1 app was updated").waitFor();
        await frame.getByText("Broken App was not installed").waitFor();
        await button("Installed (2)").waitFor();
        await button("Update all (1)").waitFor();
        await open("Apps", "apps");
        await button("Update all (1)").waitFor();
    },

    "the device can be controlled": async () => {
        const value = path => fs.readFileSync(`${root}/sys/class/${path}/brightness`, "utf8");
        const sound = root + "/../sound";
        await open("Device controls", "controls");
        await frame.getByRole("slider", { name: "Screen brightness" }).press("ArrowRight");
        await until("the screen is brighter", () => value("backlight/backlight") === "55");
        await frame.getByRole("slider", { name: "Volume" }).press("ArrowLeft");
        await until("it is quieter", () => fs.existsSync(sound) && fs.readFileSync(sound, "utf8") === "35%\n");

        // cutting the power needs a confirmation
        const output = text("Grove port");
        await output.click();
        await button("Cancel").click();
        assert.equal(value("leds/grove_5v_out"), "1");
        await output.click();
        await button("Turn off").click();
        await until("the output is off", () => value("leds/grove_5v_out") === "0");
        await output.click();
        await until("the output is on", () => value("leds/grove_5v_out") === "1");

        await button("Restart launcher").click();
        await until("the launcher restarts", () => fs.existsSync(root + "/../launched.restarted"));
    },

    "pages in the background leave the device alone": async () => {
        await until("everything stops", () => ![SCREEN, SENSORS, CAMERA].some(runs));
        await open("Screen", "screen");
        await button("Start live view").click();
        await isLive("Device screen");
        assert.equal(await frame.getByRole("switch").isChecked(), false);
    },

    "the debug report can be copied": async () => {
        const collected = () => until("the report is complete", () => button("Run again").isEnabled());
        await open("CardputerZero debug", "debug");
        await collected();
        await button("Copy report").click();
        await text("Copied").waitFor();
        const report = await page.evaluate(() => navigator.clipboard.readText());
        assert.match(report, /== System[^]*== Controls and buses/);

        // some browsers refuse the modern way of copying
        await page.evaluate(() => navigator.clipboard.writeText(""));
        await button("Run again").click();
        await collected();
        await frame.locator("body").evaluate(() => {
            navigator.clipboard.writeText = () => Promise.reject(new Error("not allowed"));
        });
        await button("Copy report").click();
        await text("Copied").waitFor();
        assert.match(await page.evaluate(() => navigator.clipboard.readText()), /== System[^]*== Controls and buses/);

        const file = await saved("Save report");
        assert.match(fs.readFileSync(file.path, "utf8"), /== System[^]*== Controls and buses/);
    },

    "there were no errors in the browser": () => assert.deepEqual(pageErrors, []),

    // last, because Cockpit cannot continue a --local-session after the page is reloaded
    "the extension can update itself": async () => {
        await open("Apps", "apps");
        installOld("old-extension");
        await open("Device controls", "controls");
        await text("Version 0~git2 is available.").waitFor();
        await button("Update").click();
        await text("This is the latest version.").waitFor();
        await Promise.all([page.waitForEvent("load"), button("Reload page").click()]);
    }
};

try {
    // cockpit-ws may still be starting
    await until("Cockpit answers", () => fetch(url).then(() => true, () => false));
    await page.goto(url + "/m5cardputer/screen");
    frame = page.frameLocator('iframe[name$="/m5cardputer/screen"]');

    for (const [name, step] of Object.entries(steps)) {
        try {
            await step();
            console.log("ok      " + name);
        } catch (error) {
            console.log("FAILED  " + name + "\n\n" + error.stack);
            console.log("\nThe page shows:\n" + await frame.locator("body").innerText()
                    .catch(() => "nothing"));
            console.log("\nErrors in the browser:", pageErrors);
            process.exitCode = 1;
            break;
        }
    }
} finally {
    await browser.close();
}
