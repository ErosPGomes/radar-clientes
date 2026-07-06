// servidor estático só para pré-visualizar a pasta web/ (versão hospedada)
import express from 'express';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const app = express();
app.use(express.static(path.join(__dirname, 'web')));
app.listen(3020, () => console.log('web/ em http://localhost:3020'));
