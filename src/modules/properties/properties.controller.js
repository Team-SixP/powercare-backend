// properties controller: thin handlers for estates, buildings and units.
import * as properties from './properties.service.js';

export async function listEstateTechnicians(req, res) {
  res.json({
    data: await properties.listEstateTechnicians(req.user, req.validated.params.estateId),
  });
}
