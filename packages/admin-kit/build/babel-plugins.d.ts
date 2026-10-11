// These two Babel syntax plugins ship no types. They are only passed to Babel
// as plugin values, so an opaque type is all the build needs.
declare module '@babel/plugin-syntax-jsx' {
  const plugin: import('@babel/core').PluginItem
  export default plugin
}
declare module '@babel/plugin-syntax-typescript' {
  const plugin: import('@babel/core').PluginItem
  export default plugin
}
