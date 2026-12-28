const { contextBridge, ipcRenderer } = require('electron')

// 仅暴露白名单通道：渲染进程不直接访问 Node、文件系统或网络
const api = Object.freeze({
  getAppInfo: () => ipcRenderer.invoke('app:get-info'),
})

contextBridge.exposeInMainWorld('mailAgent', api)
