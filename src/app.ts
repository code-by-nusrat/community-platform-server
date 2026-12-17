import express, { type Express, type Request, type Response } from 'express';
import router from './routes/index.js';

const app: Express = express();


app.use('/api/v1',router)
app.get('/', (req: Request, res: Response) => {
  res.send('Hello Bechedaw.com!');
});
export default app;
//app.listen(5000);