// assignments controller: thin handlers for technician jobs.
import * as jobs from './assignments.service.js';

const id = (req) => req.validated.params.assignmentId;

export async function listAssignments(req, res) {
  res.json(await jobs.listAssignments(req.user, req.validated.query));
}

export async function listMyAssignments(req, res) {
  res.json(await jobs.listMyAssignments(req.user, req.validated.query));
}

export async function createAssignment(req, res) {
  res.status(201).json({ data: await jobs.createAssignment(req.user, req.validated.body) });
}

export async function getAssignment(req, res) {
  res.json({ data: await jobs.getAssignment(req.user, id(req)) });
}

export async function startAssignment(req, res) {
  res.json({ data: await jobs.startAssignment(req.user, id(req), req.validated.body) });
}

export async function completeAssignment(req, res) {
  res.json({ data: await jobs.completeAssignment(req.user, id(req), req.validated.body) });
}

export async function confirmAssignment(req, res) {
  res.json({ data: await jobs.confirmAssignment(req.user, id(req)) });
}

export async function sendBackAssignment(req, res) {
  res.json({ data: await jobs.sendBackAssignment(req.user, id(req), req.validated.body) });
}
