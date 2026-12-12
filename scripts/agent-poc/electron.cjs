const {app}=require('electron');
app.setPath('userData',require('node:path').join(__dirname,'profile'));
app.disableHardwareAcceleration();
app.whenReady().then(()=>import('./lab.mjs')).then(m=>m.run()).then(result=>{console.log(JSON.stringify(result));app.exit(0)}).catch(e=>{console.error(e);app.exit(1)});
