/*
 * SPDX-License-Identifier: LGPL-2.1-or-later
 */

import React, { useEffect, useRef, useState } from 'react';
import { Alert } from "@patternfly/react-core/dist/esm/components/Alert/index.js";
import { Button } from "@patternfly/react-core/dist/esm/components/Button/index.js";
import { Flex } from "@patternfly/react-core/dist/esm/layouts/Flex/index.js";
import { FormSelect, FormSelectOption } from "@patternfly/react-core/dist/esm/components/FormSelect/index.js";
import { Stack } from "@patternfly/react-core/dist/esm/layouts/Stack/index.js";

import cockpit from 'cockpit';

import { type PictureSize, errorText, openCamera, saveBlob } from './device';
import { TimeLapses } from './timelapse';

const _ = cockpit.gettext;

const SIZES: PictureSize[] = [
    { width: 640, height: 480, framerate: 15 },
    { width: 1280, height: 960, framerate: 10 },
    { width: 1920, height: 1080, framerate: 5 },
];
const CAMERA_STOP_TIME = 2000; // ms, a bit more than helpers/camera.py can take

/* Local time, in a form that sorts well and is allowed in file names */
function timestamp(): string {
    const now = new Date();
    return new Date(now.getTime() - now.getTimezoneOffset() * 60000).toISOString()
            .slice(0, 19)
            .replace("T", "_")
            .replace(/:/g, "-");
}

function explain(error: unknown): string {
    const text = errorText(error);
    if (/is not installed/.test(text))
        return _("The camera software (rpicam-vid) is not installed.");
    if (/no cameras available/i.test(text))
        return _("No camera was found.");
    if (/busy|acquire/i.test(text))
        return _("Another program is using the camera. Close it, then try again.");
    return text;
}

export const Camera = () => {
    const canvas = useRef<HTMLCanvasElement>(null);
    const latest = useRef<Blob | null>(null);
    const [size, setSize] = useState(SIZES[0]);
    const [active, setActive] = useState(false);
    const [stopping, setStopping] = useState(false);
    const [hasPicture, setHasPicture] = useState(false);
    const [lapseRunning, setLapseRunning] = useState(false);
    const [error, setError] = useState<string | null>(null);

    useEffect(() => {
        if (!active)
            return;
        let closed = false;
        let drawing = false;
        const camera = openCamera(size, jpeg => {
            // skip pictures that arrive faster than the browser can show them
            if (drawing)
                return;
            drawing = true;
            const blob = new Blob([jpeg], { type: "image/jpeg" });
            createImageBitmap(blob)
                    .then(picture => {
                        const target = canvas.current;
                        if (target) {
                            target.width = picture.width;
                            target.height = picture.height;
                            target.getContext("2d")?.drawImage(picture, 0, 0);
                        }
                        picture.close();
                        latest.current = blob;
                        setHasPicture(true);
                    })
                    .catch(ex => console.warn("camera picture could not be decoded:", ex))
                    .finally(() => { drawing = false });
        });
        const stopped = (message: string) => {
            if (!closed) {
                setError(message);
                setActive(false);
            }
        };
        camera.process.then(() => stopped(_("The camera stopped."))).catch(ex => stopped(explain(ex)));
        return () => {
            closed = true;
            latest.current = null;
            setHasPicture(false);
            camera.close();
        };
    }, [active, size]);

    // only one program can use the camera, so wait until it is free again
    const stop = async () => {
        if (!active)
            return;
        setActive(false);
        setStopping(true);
        await new Promise(resolve => window.setTimeout(resolve, CAMERA_STOP_TIME));
        setStopping(false);
    };

    const changeSize = async (index: number) => {
        await stop();
        setSize(SIZES[index]);
        setActive(active);
    };

    return (
        <Stack hasGutter>
            {error && <Alert isInline variant="danger" title={_("The camera cannot be shown")}>{error}</Alert>}
            <Flex>
                <Button
                    variant={active ? "secondary" : "primary"} isDisabled={lapseRunning || stopping}
                    onClick={() => { setError(null); if (active) stop(); else setActive(true); }}
                >
                    {active ? _("Stop camera") : _("Start camera")}
                </Button>
                {active &&
                    <Button
                        isDisabled={!hasPicture}
                        onClick={() => { if (latest.current) saveBlob(latest.current, `cardputerzero_${timestamp()}.jpg`); }}
                    >
                        {_("Save photo")}
                    </Button>}
                <div>
                    <FormSelect
                        aria-label={_("Picture size")} value={SIZES.indexOf(size)} isDisabled={lapseRunning || stopping}
                        onChange={(_event, index) => { setError(null); changeSize(Number(index)) }}
                    >
                        {SIZES.map(({ width, height }, index) =>
                            <FormSelectOption key={width} value={index} label={`${width} × ${height}`} />)}
                    </FormSelect>
                </div>
            </Flex>
            {active && <canvas ref={canvas} className="camera-picture" role="img" aria-label={_("Live camera picture")} />}
            <TimeLapses size={size} onStart={stop} onRunning={setLapseRunning} />
        </Stack>
    );
};
