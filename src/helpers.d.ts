// build.js bundles the helper scripts as text
declare module '*.sh' {
    const script: string;
    export default script;
}

declare module '*.py' {
    const script: string;
    export default script;
}
