export function notFound(req, res) {
  res.status(404).json({
    error: {
      codigo: 'ROTA_NAO_ENCONTRADA',
      mensagem: `Rota ${req.method} ${req.originalUrl} não existe.`,
    },
  });
}

export default notFound;
