const { app, BrowserWindow, ipcMain, Tray, Menu, globalShortcut, screen } = require('electron');
const path = require('path');
const db = require('./database');

let mainWindow = null;
let alertWindow = null;
let alertCloseTimer = null;
let tray = null;
let isQuiting = false;

function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1000,
    height: 800,
    webPreferences: {
      nodeIntegration: true,
      contextIsolation: false
    }
  });

  mainWindow.loadFile('index.html');

  mainWindow.on('close', (event) => {
    if (!isQuiting) {
      event.preventDefault();
      mainWindow.hide();
    }
  });
}

function positionAlertWindow() {
  if (!alertWindow) return;

  const { workArea } = screen.getPrimaryDisplay();
  const bounds = alertWindow.getBounds();
  const margin = 18;

  alertWindow.setPosition(
    workArea.x + workArea.width - bounds.width - margin,
    workArea.y + workArea.height - bounds.height - margin
  );
}

function showPostureAlert(frameData) {
  if (!alertWindow || alertWindow.isDestroyed()) {
    alertWindow = new BrowserWindow({
      width: 300,
      height: 218,
      frame: false,
      resizable: false,
      movable: false,
      minimizable: false,
      maximizable: false,
      skipTaskbar: true,
      alwaysOnTop: true,
      transparent: true,
      show: false,
      webPreferences: {
        nodeIntegration: true,
        contextIsolation: false
      }
    });

    alertWindow.loadFile('alert.html');
    alertWindow.on('closed', () => {
      alertWindow = null;
      if (alertCloseTimer) {
        clearTimeout(alertCloseTimer);
        alertCloseTimer = null;
      }
    });
  }

  positionAlertWindow();
  alertWindow.setAlwaysOnTop(true, 'floating');
  alertWindow.showInactive();

  const sendFrame = () => {
    if (alertWindow && !alertWindow.isDestroyed() && frameData) {
      alertWindow.webContents.send('posture-alert-frame', frameData);
    }
  };

  if (alertWindow.webContents.isLoading()) {
    alertWindow.webContents.once('did-finish-load', sendFrame);
  } else {
    sendFrame();
  }

  if (alertCloseTimer) clearTimeout(alertCloseTimer);
  alertCloseTimer = setTimeout(() => {
    if (alertWindow && !alertWindow.isDestroyed()) {
      alertWindow.close();
    }
  }, 9000);
}

app.whenReady().then(() => {
  createWindow();

  globalShortcut.register('Control+Q', () => {
    isQuiting = true;
    app.quit();
  });

  tray = new Tray(path.join(__dirname, 'icon.png'));

  const contextMenu = Menu.buildFromTemplate([
    {
      label: 'Abrir aplicación',
      click: () => {
        if (mainWindow) {
          mainWindow.show();
          mainWindow.focus();
        }
      }
    },
    {
      label: 'Salir',
      click: () => {
        isQuiting = true;
        app.quit();
      }
    }
  ]);

  tray.setToolTip('Monitor de Postura');
  tray.setContextMenu(contextMenu);

  tray.on('click', () => {
    if (mainWindow) {
      mainWindow.show();
      mainWindow.focus();
    }
  });
});

app.on('before-quit', () => {
  isQuiting = true;
});

app.on('will-quit', () => {
  globalShortcut.unregisterAll();
});

ipcMain.on('mostrar-alerta', (event, frameData) => {
  showPostureAlert(frameData);
});

ipcMain.on('actualizar-alerta-postura', (event, frameData) => {
  if (alertWindow && !alertWindow.isDestroyed() && frameData) {
    alertWindow.webContents.send('posture-alert-frame', frameData);
  }
});

ipcMain.on('cerrar-alerta-postura', () => {
  if (alertWindow && !alertWindow.isDestroyed()) {
    alertWindow.close();
  }
});

// Guardar evento en base de datos
ipcMain.on('guardar-evento', (event, data) => {
  const { usuario_id, tiempo } = data;

  db.run(
    'INSERT INTO eventos (usuario_id, tiempo_mala_postura) VALUES (?, ?)',
    [usuario_id, tiempo],
    (err) => {
      if (err) {
        console.error('Error al guardar evento:', err);
      } else {
        console.log('Evento guardado en la base de datos');
      }
    }
  );
});

// Crear o buscar usuario
ipcMain.handle('guardar-usuario', async (event, nombre) => {
  return new Promise((resolve, reject) => {
    db.get(
      'SELECT id FROM usuarios WHERE nombre = ?',
      [nombre],
      (err, row) => {
        if (err) {
          console.error('Error al buscar usuario:', err);
          reject(err);
          return;
        }

        if (row) {
          resolve(row.id);
        } else {
          db.run(
            'INSERT INTO usuarios (nombre) VALUES (?)',
            [nombre],
            function (err) {
              if (err) {
                console.error('Error al crear usuario:', err);
                reject(err);
              } else {
                resolve(this.lastID);
              }
            }
          );
        }
      }
    );
  });
});

// Obtener historial con nombre de usuario
ipcMain.handle('obtener-eventos', async () => {
  return new Promise((resolve, reject) => {
    db.all(
      `
      SELECT 
        eventos.id,
        eventos.usuario_id,
        usuarios.nombre AS usuario_nombre,
        eventos.tiempo_mala_postura,
        eventos.fecha
      FROM eventos
      LEFT JOIN usuarios ON eventos.usuario_id = usuarios.id
      ORDER BY eventos.id DESC
      `,
      [],
      (err, rows) => {
        if (err) {
          console.error('Error al obtener eventos:', err);
          reject(err);
        } else {
          resolve(rows);
        }
      }
    );
  });
});
