export function errorHandler(error, req, res, next) {
  if (res.headersSent) return next(error);
  const statusCode = Number(error.statusCode || error.status) || 500;
  if (statusCode >= 500) console.error("API Error:", error.message);
  res.status(statusCode).json({
    success: false,
    message: statusCode >= 500 ? "Internal server error" : error.message,
  });
}
export function notFound(req, res) {
  res.status(404).json({ success: false, message: "API route not found" });
}
