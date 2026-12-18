'use strict';

const normalizeVer = (s) => (s || '').trim().replace(/^v/i, '').toLowerCase();

/**
 * Closes open non-feature-req issues in milestones matching a published release
 * or closed milestone, and closes the matching milestone if still open.
 */
module.exports = async function closeMilestonedIssues({ github, context, core }) {
  const { owner, repo } = context.repo;
  const releases = await github.paginate(github.rest.repos.listReleases, {
    owner,
    repo,
    per_page: 100,
  });

  const publishedByTag = new Map();
  for (const r of releases) {
    if (r.draft || r.prerelease) continue;
    const v = normalizeVer(r.tag_name);
    if (v && !publishedByTag.has(v)) publishedByTag.set(v, r);
  }

  const targetMilestones = [];
  if (context.eventName === 'milestone' && context.payload.milestone) {
    targetMilestones.push({
      milestone: context.payload.milestone,
      release: publishedByTag.get(normalizeVer(context.payload.milestone.title)) || null,
    });
  } else {
    const allMilestones = await github.paginate(github.rest.issues.listMilestones, {
      owner,
      repo,
      state: 'all',
      per_page: 100,
    });
    for (const m of allMilestones) {
      const mVer = normalizeVer(m.title);
      if (context.eventName === 'release' && context.payload.release) {
        const rel = context.payload.release;
        if (mVer && mVer === normalizeVer(rel.tag_name) && !rel.draft && !rel.prerelease) {
          targetMilestones.push({ milestone: m, release: rel });
        }
      } else {
        const matchedRelease = publishedByTag.get(mVer) || null;
        if (m.state === 'closed' || matchedRelease) {
          targetMilestones.push({ milestone: m, release: matchedRelease });
        }
      }
    }
  }

  for (const { milestone, release } of targetMilestones) {
    const openIssues = await github.paginate(github.rest.issues.listForRepo, {
      owner,
      repo,
      milestone: milestone.number,
      state: 'open',
      per_page: 100,
    });

    for (const issue of openIssues) {
      if (issue.pull_request) continue;
      const labels = (issue.labels || []).map((l) => (typeof l === 'string' ? l : l?.name || '').toLowerCase());
      if (labels.includes('feature-req')) continue;

      const releaseRef = release ? `[${release.tag_name}](${release.html_url})` : `milestone \`${milestone.title}\``;

      await github.rest.issues.createComment({
        owner,
        repo,
        issue_number: issue.number,
        body: `Closing as addressed in ${releaseRef}. If this still reproduces after updating, please reopen or open a new report with a fresh debug log.`,
      });
      await github.rest.issues.update({
        owner,
        repo,
        issue_number: issue.number,
        state: 'closed',
        state_reason: 'completed',
      });
      core.info(`Closed #${issue.number} for milestone "${milestone.title}"`);
    }

    if (release && milestone.state === 'open') {
      await github.rest.issues.updateMilestone({
        owner,
        repo,
        milestone_number: milestone.number,
        state: 'closed',
      });
      core.info(`Closed milestone #${milestone.number} ("${milestone.title}") after release ${release.tag_name}`);
    }
  }
};
