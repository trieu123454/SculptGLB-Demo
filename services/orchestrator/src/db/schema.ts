import {
  boolean,
  integer,
  jsonb,
  pgTable,
  text,
  timestamp,
} from 'drizzle-orm/pg-core';
import type { JobStatus, JobType, MeshStats } from '@sculpt-glb/shared-types';

export const jobsTable = pgTable('jobs', {
  id: text('id').primaryKey(),
  type: text('type').$type<JobType>().notNull(),
  status: text('status').$type<JobStatus>().notNull(),
  progress: integer('progress').notNull().default(0),
  stageMessage: text('stage_message').notNull().default(''),
  inputJson: jsonb('input_json').$type<Record<string, unknown>>().notNull(),
  outputGlbKey: text('output_glb_key'),
  statsJson: jsonb('stats_json').$type<MeshStats>(),
  error: text('error'),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
});

export const assetsTable = pgTable('assets', {
  id: text('id').primaryKey(),
  jobId: text('job_id')
    .notNull()
    .references(() => jobsTable.id, { onDelete: 'cascade' }),
  name: text('name').notNull(),
  glbKey: text('glb_key').notNull(),
  byteLength: integer('byte_length').notNull(),
  rigged: boolean('rigged').notNull().default(false),
  boneCount: integer('bone_count').notNull().default(0),
  animationNames: jsonb('animation_names').$type<string[]>().notNull().default([]),
  statsJson: jsonb('stats_json').$type<MeshStats>().notNull(),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
});
