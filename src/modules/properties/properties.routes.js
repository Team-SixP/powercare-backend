// properties routes: /api/v1/estates, /api/v1/buildings and /api/v1/units.
// Estate access (EstateStaff) is checked in the service.
import { Router } from 'express';
import { authenticate } from '../../middleware/authenticate.js';
import { requireRole } from '../../middleware/requireRole.js';
import { validate } from '../../middleware/validate.js';
import * as controller from './properties.controller.js';
import {
  addStaffBody,
  buildingIdParams,
  createBuildingBody,
  createEstateBody,
  createUnitBody,
  estateIdParams,
  estateStaffParams,
  listEstatesQuery,
  qrQuery,
  staffQuery,
  unitIdParams,
  updateEstateBody,
  updateSettingsBody,
} from './properties.schemas.js';

const staff = requireRole('MANAGER', 'TECHNICIAN', 'ADMIN');
const managers = requireRole('MANAGER', 'ADMIN');
const admins = requireRole('ADMIN');
const estate = { params: estateIdParams };

export const estatesRouter = Router();
estatesRouter.use(authenticate, staff);

estatesRouter.get('/', validate({ query: listEstatesQuery }), controller.listEstates);
estatesRouter.post('/', admins, validate({ body: createEstateBody }), controller.createEstate);
estatesRouter.get('/:estateId', validate(estate), controller.getEstate);
estatesRouter.patch(
  '/:estateId',
  admins,
  validate({ ...estate, body: updateEstateBody }),
  controller.updateEstate,
);
estatesRouter.get('/:estateId/settings', validate(estate), controller.getSettings);
estatesRouter.patch(
  '/:estateId/settings',
  managers,
  validate({ ...estate, body: updateSettingsBody }),
  controller.updateSettings,
);
estatesRouter.get(
  '/:estateId/staff',
  managers,
  validate({ ...estate, query: staffQuery }),
  controller.listEstateStaff,
);
estatesRouter.post(
  '/:estateId/staff',
  admins,
  validate({ ...estate, body: addStaffBody }),
  controller.addEstateStaff,
);
estatesRouter.delete(
  '/:estateId/staff/:userId',
  admins,
  validate({ params: estateStaffParams }),
  controller.removeEstateStaff,
);
estatesRouter.get(
  '/:estateId/technicians',
  managers,
  validate(estate),
  controller.listEstateTechnicians,
);
estatesRouter.get('/:estateId/buildings', validate(estate), controller.listBuildings);
estatesRouter.post(
  '/:estateId/buildings',
  managers,
  validate({ ...estate, body: createBuildingBody }),
  controller.createBuilding,
);

export const buildingsRouter = Router();
buildingsRouter.use(authenticate, staff);

buildingsRouter.get(
  '/:buildingId/units',
  validate({ params: buildingIdParams }),
  controller.listUnits,
);
buildingsRouter.post(
  '/:buildingId/units',
  managers,
  validate({ params: buildingIdParams, body: createUnitBody }),
  controller.createUnit,
);
buildingsRouter.get(
  '/:buildingId/qr',
  validate({ params: buildingIdParams, query: qrQuery }),
  controller.getBuildingQr,
);

export const unitsRouter = Router();
unitsRouter.use(authenticate, staff);

unitsRouter.get(
  '/:unitId/qr',
  validate({ params: unitIdParams, query: qrQuery }),
  controller.getUnitQr,
);
unitsRouter.get('/:unitId/history', validate({ params: unitIdParams }), controller.getUnitHistory);
