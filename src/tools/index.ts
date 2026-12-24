import type { ToolDef } from "./types.js";
import { courseTools } from "./courses.js";
import { groupTools } from "./groups.js";
import { assignmentTools } from "./assignments.js";
import { courseworkTools } from "./coursework.js";
import { submissionTools } from "./submissions.js";
import { gradeTools } from "./grades.js";
import { feedbackTools } from "./feedback.js";
import { moduleTools } from "./modules.js";
import { pageTools } from "./pages.js";
import { calendarTools } from "./calendar.js";
import { announcementTools } from "./announcements.js";
import { discussionTools } from "./discussions.js";
import { fileTools } from "./files.js";
import { messageTools } from "./messages.js";
import { notificationTools } from "./notifications.js";
import { recentChangeTools } from "./recent-changes.js";
import { profileTools } from "./profile.js";
import { quizTools } from "./quizzes.js";
import { rubricTools } from "./rubrics.js";
import { progressTools } from "./progress.js";

export const allTools: ToolDef[] = [
    ...courseTools,
    ...groupTools,
    ...assignmentTools,
    ...courseworkTools,
    ...submissionTools,
    ...gradeTools,
    ...feedbackTools,
    ...moduleTools,
    ...pageTools,
    ...calendarTools,
    ...announcementTools,
    ...discussionTools,
    ...fileTools,
    ...messageTools,
    ...notificationTools,
    ...recentChangeTools,
    ...profileTools,
    ...quizTools,
    ...rubricTools,
    ...progressTools,
];
