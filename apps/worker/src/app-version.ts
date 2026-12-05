import manifest from '../../../package.json';

// Web and worker ship as one release, so the version this worker runs is the
// root workspace manifest's, as the web app reads it. The bundle inlines it.
export const APP_VERSION: string = manifest.version;
