/*
 * SPDX-License-Identifier: LGPL-2.1-or-later
 */

import React, { useEffect, useState } from 'react';
import { Page, PageSection } from '@patternfly/react-core/dist/esm/components/Page/index.js';
import { Stack } from "@patternfly/react-core/dist/esm/layouts/Stack/index.js";

import cockpit from 'cockpit';
import { useEvent } from 'hooks';
import { superuser } from 'superuser';

import { Apps } from './apps';
import { Camera } from './camera';
import { DeviceControls } from './controls';
import { Debug } from './debug';
import { Screen } from './screen';
import { Sensors } from './sensors';
import { JobStatus, Store, useInstaller } from './store';

export const Application = ({ page }: { page: string }) => {
    const installer = useInstaller();
    useEvent(superuser, "changed");
    const admin = superuser.allowed === true;

    // Cockpit keeps visited pages loaded. Hidden ones must not use the device,
    // and the lists of apps are reloaded when their page is shown again.
    const [hidden, setHidden] = useState(cockpit.hidden);
    useEffect(() => {
        const update = () => setHidden(cockpit.hidden);
        cockpit.addEventListener("visibilitychange", update);
        return () => cockpit.removeEventListener("visibilitychange", update);
    }, []);
    const busy = installer.busy || hidden;

    return (
        <Page className='pf-m-no-sidebar'>
            <PageSection hasBodyWrapper={false} className="page-content">
                <Stack hasGutter>
                    <JobStatus {...installer} />
                    {page === "screen" && !hidden && <Screen />}
                    {page === "apps" && <Apps admin={admin} installer={{ ...installer, busy }} />}
                    {page === "store" && <Store admin={admin} installer={{ ...installer, busy }} />}
                    {page === "camera" && !hidden && <Camera />}
                    {page === "sensors" && !hidden && <Sensors />}
                    {page === "controls" && !hidden && <DeviceControls admin={admin} installer={installer} />}
                    {page === "debug" && <Debug />}
                </Stack>
            </PageSection>
        </Page>
    );
};
