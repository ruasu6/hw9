export class AppError extends Error {
  constructor(message, status = 400, code) { super(message); this.status = status;if(code)this.code=code; }
}
