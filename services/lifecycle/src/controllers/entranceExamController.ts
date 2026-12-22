import type { Request, Response } from "express";
import { entranceExamService } from "../services/entranceExamService";
import { allowRequestShared } from "../lib/rateLimit";
import { publicRequestToken } from "../lib/publicRequest";

function sendError(res: Response, err: any, fallback: string) {
  res.status(err?.status || 500).json({ error: err?.message || fallback, code: err?.code });
}

async function limited(
  req: Request,
  res: Response,
  key: string,
  limit: number,
  scope?: string
): Promise<boolean> {
  // Always include the caller: a paper-wide bucket alone would throttle every
  // applicant of the same paper (autosave runs 120x/min per candidate).
  const caller = String(req.ip || "unknown");
  const bucket = scope ? `exam:${key}:${scope}:${caller}` : `exam:${key}:${caller}`;
  if (await allowRequestShared(bucket, limit)) return false;
  res.status(429).json({ error: "Too many requests. Try again shortly." });
  return true;
}

export const entranceExamController = {
  // --- catalog -------------------------------------------------------------
  async listSubjects(req: Request, res: Response) {
    try {
      res.json({
        items: await entranceExamService.listSubjects(
          req.params.schoolId,
          req.query.includeInactive === "true"
        ),
      });
    } catch (err: any) {
      sendError(res, err, "Failed to load subjects");
    }
  },

  async createSubject(req: Request, res: Response) {
    try {
      const subject = await entranceExamService.createSubject(
        req.params.schoolId,
        req.body || {},
        (req as any).user
      );
      res.status(201).json(subject);
    } catch (err: any) {
      sendError(res, err, "Failed to create subject");
    }
  },

  async updateSubject(req: Request, res: Response) {
    try {
      res.json(
        await entranceExamService.updateSubject(
          req.params.schoolId,
          req.params.subjectId,
          req.body || {}
        )
      );
    } catch (err: any) {
      sendError(res, err, "Failed to update subject");
    }
  },

  async listQuestions(req: Request, res: Response) {
    try {
      res.json({
        items: await entranceExamService.listQuestions(
          req.params.schoolId,
          req.params.subjectId
        ),
      });
    } catch (err: any) {
      sendError(res, err, "Failed to load questions");
    }
  },

  async listQuestionBank(req: Request, res: Response) {
    try {
      res.json(
        await entranceExamService.listQuestionBank(req.params.schoolId, {
          search: req.query.search ? String(req.query.search) : undefined,
          subjectId: req.query.subjectId ? String(req.query.subjectId) : undefined,
          page: Number(req.query.page) || 1,
          pageSize: Number(req.query.pageSize) || 50,
        })
      );
    } catch (err: any) {
      sendError(res, err, "Failed to load the question bank");
    }
  },

  async createQuestion(req: Request, res: Response) {
    try {
      const question = await entranceExamService.createQuestion(
        req.params.schoolId,
        req.params.subjectId,
        req.body || {},
        (req as any).user
      );
      res.status(201).json(question);
    } catch (err: any) {
      sendError(res, err, "Failed to create question");
    }
  },

  async updateQuestion(req: Request, res: Response) {
    try {
      res.json(
        await entranceExamService.updateQuestion(
          req.params.schoolId,
          req.params.subjectId,
          req.params.questionId,
          req.body || {}
        )
      );
    } catch (err: any) {
      sendError(res, err, "Failed to update question");
    }
  },

  async deleteQuestion(req: Request, res: Response) {
    try {
      res.json(
        await entranceExamService.deleteQuestion(
          req.params.schoolId,
          req.params.subjectId,
          req.params.questionId
        )
      );
    } catch (err: any) {
      sendError(res, err, "Failed to delete question");
    }
  },

  async importQuestions(req: Request, res: Response) {
    try {
      res.json(
        await entranceExamService.importQuestionsFromBank(
          req.params.schoolId,
          req.params.subjectId,
          Array.isArray(req.body?.itemIds) ? req.body.itemIds : [],
          (req as any).user
        )
      );
    } catch (err: any) {
      sendError(res, err, "Failed to import bank questions");
    }
  },

  async submitQuestion(req: Request, res: Response) {
    try {
      const question = await entranceExamService.submitQuestion(
        req.params.schoolId,
        req.params.subjectId,
        req.body || {},
        (req as any).user
      );
      res.status(201).json(question);
    } catch (err: any) {
      sendError(res, err, "Failed to submit question");
    }
  },

  async reviewQuestion(req: Request, res: Response) {
    try {
      res.json(
        await entranceExamService.reviewQuestion(
          req.params.schoolId,
          req.params.subjectId,
          req.params.questionId,
          req.body || {},
          (req as any).user
        )
      );
    } catch (err: any) {
      sendError(res, err, "Failed to review question");
    }
  },

  // --- per-application -----------------------------------------------------
  async reviewSchedule(req: Request, res: Response) {
    try {
      res.json(
        await entranceExamService.reviewScheduledEntrance(
          req.params.id,
          req.body || {},
          (req as any).user
        )
      );
    } catch (err: any) {
      sendError(res, err, "Failed to review the scheduled entrance");
    }
  },

  async listPapers(req: Request, res: Response) {
    try {
      res.json({ items: await entranceExamService.listPapers(req.params.id) });
    } catch (err: any) {
      sendError(res, err, "Failed to load papers");
    }
  },

  async issuePaper(req: Request, res: Response) {
    try {
      const paper = await entranceExamService.issuePaper(
        req.params.id,
        req.body || {},
        (req as any).user
      );
      res.status(201).json(paper);
    } catch (err: any) {
      sendError(res, err, "Failed to issue paper");
    }
  },

  async gradePaper(req: Request, res: Response) {
    try {
      res.json(
        await entranceExamService.gradePaper(
          req.params.id,
          req.params.paperId,
          req.body || {},
          (req as any).user
        )
      );
    } catch (err: any) {
      sendError(res, err, "Failed to grade paper");
    }
  },

  async voidPaper(req: Request, res: Response) {
    try {
      res.json(
        await entranceExamService.voidPaper(
          req.params.id,
          req.params.paperId,
          req.body?.reason ? String(req.body.reason) : undefined,
          (req as any).user
        )
      );
    } catch (err: any) {
      sendError(res, err, "Failed to void paper");
    }
  },

  async recordResult(req: Request, res: Response) {
    try {
      res.json(
        await entranceExamService.recordSubjectResult(
          req.params.id,
          req.body || {},
          (req as any).user
        )
      );
    } catch (err: any) {
      sendError(res, err, "Failed to record result");
    }
  },

  async decide(req: Request, res: Response) {
    try {
      res.json(
        await entranceExamService.decideEntrance(
          req.params.id,
          req.body || {},
          (req as any).user
        )
      );
    } catch (err: any) {
      sendError(res, err, "Failed to record the entrance decision");
    }
  },

  // --- applicant -----------------------------------------------------------
  async applicantPapers(req: Request, res: Response) {
    try {
      if (await limited(req, res, "papers", 30)) return;
      res.json(await entranceExamService.listApplicantPapers(publicRequestToken(req)));
    } catch (err: any) {
      sendError(res, err, "Failed to load papers");
    }
  },

  async applicantStart(req: Request, res: Response) {
    try {
      if (await limited(req, res, "start", 10, req.params.paperId)) return;
      res.json(
        await entranceExamService.startApplicantPaper(
          publicRequestToken(req),
          req.params.paperId
        )
      );
    } catch (err: any) {
      sendError(res, err, "Failed to start the paper");
    }
  },

  async applicantSubmit(req: Request, res: Response) {
    try {
      if (await limited(req, res, "submit", 10, req.params.paperId)) return;
      res.json(
        await entranceExamService.submitApplicantPaper(
          publicRequestToken(req),
          req.params.paperId,
          req.body?.answers
        )
      );
    } catch (err: any) {
      sendError(res, err, "Failed to submit the paper");
    }
  },

  async applicantSave(req: Request, res: Response) {
    try {
      if (await limited(req, res, "save", 120, req.params.paperId)) return;
      res.json(
        await entranceExamService.saveApplicantProgress(
          publicRequestToken(req),
          req.params.paperId,
          req.body || {}
        )
      );
    } catch (err: any) {
      sendError(res, err, "Failed to save the paper");
    }
  },
};
