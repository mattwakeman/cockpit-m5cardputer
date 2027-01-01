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

import { errorText, runProbe } from './device';

const _ = cockpit.gettext;

export const Debug = () => {
    const text = useRef<HTMLTextAreaElement>(null);
    const [report, setReport] = useState<string | null>(null);
    const [error, setError] = useState<string | null>(null);
    const [copied, setCopied] = useState<string | null>(null);
    const [attempt, setAttempt] = useState(0);

    useEffect(() => {
        let closed = false;
        const process = runProbe();
        process
                .then(output => { if (!closed) setReport(output); })
                .catch(ex => { if (!closed) setError(errorText(ex)); });
        return () => {
            closed = true;
            process.close("terminated");
        };
    }, [attempt]);

    const copy = async () => {
        text.current?.select();
        try {
            await navigator.clipboard.writeText(report!);
            setCopied(_("Copied"));
        } catch {
            // browsers only allow this on https pages
            setCopied(_("The report is selected. Press Ctrl+C or ⌘C to copy it."));
        }
    };

    const again = () => {
        setReport(null);
        setError(null);
        setCopied(null);
        setAttempt(attempt + 1);
    };

    return (
        <Stack hasGutter>
            <p>
                {_("This report lists the hardware and software this page depends on. It leaves out user names, the host name, Wi-Fi names, addresses and serial numbers.")}
            </p>
            {error && <Alert isInline variant="danger" title={_("The report could not be made")}>{error}</Alert>}
            <Flex>
                <Button onClick={copy} isDisabled={!report}>{_("Copy report")}</Button>
                <Button variant="secondary" onClick={again} isDisabled={!report && !error}>{_("Run again")}</Button>
                {!report && !error && <Spinner size="md" aria-label={_("Loading")} />}
                <span role="status">{copied}</span>
            </Flex>
            {report && <TextArea ref={text} className="report" aria-label={_("Report")} readOnly rows={25} value={report} />}
        </Stack>
    );
};
