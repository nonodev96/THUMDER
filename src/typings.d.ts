/* SystemJS module definition */
declare const nodeModule: NodeModule;

interface NodeModule {
  id: string;
}

interface Window {
  // biome-ignore lint/suspicious/noExplicitAny: Electron/Node.js runtime globals have no strict types
  process: any;
  // biome-ignore lint/suspicious/noExplicitAny: Electron runtime require
  require: any;
}

// DLX programs imported as text (angular.json: "loader": { ".s": "text" })
declare module "*.s" {
  const content: string;
  export default content;
}
