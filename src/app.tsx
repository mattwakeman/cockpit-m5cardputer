/*
 * SPDX-License-Identifier: LGPL-2.1-or-later
 */

import React, { useEffect, useState } from 'react';
import { Card, CardBody, CardTitle } from "@patternfly/react-core/dist/esm/components/Card/index.js";
import { Page, PageSection } from '@patternfly/react-core/dist/esm/components/Page/index.js';

import cockpit from 'cockpit';

const _ = cockpit.gettext;

export const Application = () => {
    const [model, setModel] = useState<string | null>(null);

    useEffect(() => {
        // the kernel ends the model name with a NUL byte, so read it as binary
        const file = cockpit.file('/proc/device-tree/model', { binary: true });
        file.read()
                .then(content => {
                    const text = new TextDecoder().decode(content ?? new Uint8Array());
                    setModel(text.replace(/\0+$/, ""));
                })
                .catch(() => setModel(""));
        return () => file.close();
    }, []);

    return (
        <Page className='pf-m-no-sidebar'>
            <PageSection>
                <Card>
                    <CardTitle>{_("Device")}</CardTitle>
                    <CardBody>{model === null ? _("Loading...") : model || _("Unknown device")}</CardBody>
                </Card>
            </PageSection>
        </Page>
    );
};
