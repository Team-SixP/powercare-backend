import * as properties from './properties.service.js';

const params = (req) => req.validated.params;

export async function listEstates(req, res) {
  res.json(await properties.listEstates(req.user, req.validated.query));
}

export async function createEstate(req, res) {
  res.status(201).json({ data: await properties.createEstate(req.validated.body) });
}

export async function getEstate(req, res) {
  res.json({ data: await properties.getEstate(req.user, params(req).estateId) });
}

export async function updateEstate(req, res) {
  res.json({ data: await properties.updateEstate(params(req).estateId, req.validated.body) });
}

export async function getSettings(req, res) {
  res.json({ data: await properties.getSettings(req.user, params(req).estateId) });
}

export async function updateSettings(req, res) {
  const { estateId } = params(req);
  res.json({ data: await properties.updateSettings(req.user, estateId, req.validated.body) });
}

export async function listEstateStaff(req, res) {
  const { estateId } = params(req);
  res.json({ data: await properties.listEstateStaff(req.user, estateId, req.validated.query) });
}

export async function addEstateStaff(req, res) {
  await properties.addEstateStaff(params(req).estateId, req.validated.body.userId);
  res.status(204).end();
}

export async function removeEstateStaff(req, res) {
  const { estateId, userId } = params(req);
  await properties.removeEstateStaff(estateId, userId);
  res.status(204).end();
}

export async function listEstateTechnicians(req, res) {
  res.json({ data: await properties.listEstateTechnicians(req.user, params(req).estateId) });
}

export async function listBuildings(req, res) {
  res.json({ data: await properties.listBuildings(req.user, params(req).estateId) });
}

export async function createBuilding(req, res) {
  const { estateId } = params(req);
  res
    .status(201)
    .json({ data: await properties.createBuilding(req.user, estateId, req.validated.body) });
}

export async function listUnits(req, res) {
  res.json({ data: await properties.listUnits(req.user, params(req).buildingId) });
}

export async function createUnit(req, res) {
  const { buildingId } = params(req);
  res
    .status(201)
    .json({ data: await properties.createUnit(req.user, buildingId, req.validated.body) });
}

function sendQr(res, { body, contentType, filename }) {
  res
    .set('Content-Type', contentType)
    .set('Content-Disposition', `inline; filename="${filename}"`)
    .set('Cache-Control', 'private, max-age=300')
    // The link inside depends on which frontend asked.
    .vary('Origin')
    .send(body);
}

export async function getBuildingQr(req, res) {
  const { format } = req.validated.query;
  const appUrl = properties.qrAppUrl(req.get('origin'));
  sendQr(res, await properties.getBuildingQr(req.user, params(req).buildingId, format, appUrl));
}

export async function getUnitQr(req, res) {
  const { format } = req.validated.query;
  const appUrl = properties.qrAppUrl(req.get('origin'));
  sendQr(res, await properties.getUnitQr(req.user, params(req).unitId, format, appUrl));
}

export async function getUnitHistory(req, res) {
  res.json({ data: await properties.getUnitHistory(req.user, params(req).unitId) });
}
