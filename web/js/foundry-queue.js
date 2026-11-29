export function jobState(job, now = Date.now() / 1000) {
  return job.done == null ? "untimed" : job.done <= now ? "ready" : "building";
}

export function orderedJobs(jobs, now = Date.now() / 1000) {
  const order = { ready: 0, building: 1, untimed: 2 };
  return jobs.map((job, index) => ({ job, index, state: jobState(job, now) }))
    .sort((a, b) => order[a.state] - order[b.state] || a.job.done - b.job.done || a.index - b.index);
}
