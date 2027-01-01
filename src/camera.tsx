/*
 * SPDX-License-Identifier: LGPL-2.1-or-later
 */

import React, { useEffect, useRef, useState } from 'react';
import { Alert } from "@patternfly/react-core/dist/esm/components/Alert/index.js";
import { Button } from "@patternfly/react-core/dist/esm/components/Button/index.js";
import { Stack, StackItem } from "@patternfly/react-core/dist/esm/layouts/Stack/index.js";

import cockpit from 'cockpit';

import { errorText, openCamera } from './device';

const _ = cockpit.gettext;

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
    const [active, setActive] = useState(false);
    const [error, setError] = useState<string | null>(null);

    useEffect(() => {
        if (!active)
            return;
        let closed = false;
        let drawing = false;
        const camera = openCamera(jpeg => {
            // skip pictures that arrive faster than the browser can show them
            if (drawing)
                return;
            drawing = true;
            createImageBitmap(new Blob([jpeg], { type: "image/jpeg" }))
                    .then(picture => {
                        const target = canvas.current;
                        if (target) {
                            target.width = picture.width;
                            target.height = picture.height;
                            target.getContext("2d")?.drawImage(picture, 0, 0);
                        }
                        picture.close();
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
            camera.close();
        };
    }, [active]);

    return (
        <Stack hasGutter>
            {error && <Alert isInline variant="danger" title={_("The camera cannot be shown")}>{error}</Alert>}
            <StackItem>
                <Button variant={active ? "secondary" : "primary"} onClick={() => { setError(null); setActive(!active) }}>
                    {active ? _("Stop camera") : _("Start camera")}
                </Button>
            </StackItem>
            {active && <canvas ref={canvas} className="camera-picture" role="img" aria-label={_("Live camera picture")} />}
        </Stack>
    );
};
