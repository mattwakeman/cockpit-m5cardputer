/*
 * SPDX-License-Identifier: LGPL-2.1-or-later
 */

import React, { useEffect, useRef, useState } from 'react';
import { Alert } from "@patternfly/react-core/dist/esm/components/Alert/index.js";
import { Button } from "@patternfly/react-core/dist/esm/components/Button/index.js";
import { Flex } from "@patternfly/react-core/dist/esm/layouts/Flex/index.js";
import { Spinner } from "@patternfly/react-core/dist/esm/components/Spinner/index.js";
import { Stack } from "@patternfly/react-core/dist/esm/layouts/Stack/index.js";
import { TextArea } from "@patternfly/react-core/dist/esm/components/TextArea/index.js";

import cockpit from 'cockpit';

import { errorText, runProbe, saveBlob } from './device';

const _ = cockpit.gettext;

export const Debug = () => {
    const text = useRef<HTMLTextAreaElement>(null);
    const [report, setReport] = useState("");
    const [running, setRunning] = useState(true);
    const [error, setError] = useState<string | null>(null);
    const [copied, setCopied] = useState<string | null>(null);
    const [attempt, setAttempt] = useState(0);

    useEffect(() => {
        let closed = false;
        const process = runProbe();
        // show what there is at once: a slow device can take a while
        process.stream(data => { if (!closed) setReport(old => old + data); });
        process
                .catch(ex => { if (!closed) setError(errorText(ex)); })
                .finally(() => { if (!closed) setRunning(false); });
        return () => {
            closed = true;
            process.close("terminated");
        };
    }, [attempt]);

    const copy = async () => {
        text.current?.focus();
        text.current?.select();
        let done = false;
        try {
            await navigator.clipboard.writeText(report);
            done = true;
        } catch {
            // not allowed on pages that the browser does not trust; the old way often is
            done = document.execCommand("copy");
        }
        setCopied(done ? _("Copied") : _("The browser did not allow copying. The report is selected, so copy it yourself, or save it."));
    };

    const again = () => {
        setReport("");
        setRunning(true);
        setError(null);
        setCopied(null);
        setAttempt(attempt + 1);
    };

    return (
        <Stack hasGutter>
            <p>
                {_("This report lists the hardware and software this page depends on. It leaves out user names, the host name, Wi-Fi names, addresses and serial numbers.")}
            </p>
            {error && <Alert isInline variant="danger" title={_("The report is not complete")}>{error}</Alert>}
            <Flex>
                <Button onClick={copy} isDisabled={!report}>{_("Copy report")}</Button>
                <Button
                    variant="secondary" isDisabled={!report}
                    onClick={() => saveBlob(new Blob([report], { type: "text/plain" }), "cardputerzero-report.txt")}
                >
                    {_("Save report")}
                </Button>
                <Button variant="secondary" onClick={again} isDisabled={running}>{_("Run again")}</Button>
                {running && <><Spinner size="md" aria-label={_("Loading")} /><span>{_("Collecting")}</span></>}
                <span role="status">{copied}</span>
            </Flex>
            {report && <TextArea ref={text} className="report" aria-label={_("Report")} readOnly rows={25} value={report} />}
        </Stack>
    );
};
