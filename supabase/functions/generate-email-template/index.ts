import { serve } from "https://deno.land/std@0.190.0/http/server.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { corsHeaders } from "../_shared/core/http.ts";
import { callAIJson, AIError } from "../_shared/ai/ai.ts";
import { playbook } from "../_shared/playbooks/index.ts";
import { emailTellViolations } from "../_shared/copy/aiTells.ts";
import { checkAdminAuth } from "../_shared/core/auth.ts";

interface GenerateRequest {
  templateType: string;
  industry?: string;
  tone?: string;
  purpose?: string;
  clientName?: string;
  customInstructions?: string;
  password?: string;
}

const TEMPLATE_TYPES: Record<string, { description: string; defaultPurpose: string }> = {
  welcome: {
    description: "Welcome email for new clients/leads",
    defaultPurpose: "Welcome a new client and set expectations for the partnership",
  },
  followup: {
    description: "Follow-up email after initial contact",
    defaultPurpose: "Follow up on a previous conversation or inquiry",
  },
  report: {
    description: "Marketing report or analysis delivery",
    defaultPurpose: "Deliver a marketing report with key insights and next steps",
  },
  promotion: {
    description: "Promotional or marketing campaign",
    defaultPurpose: "Promote services or special offers",
  },
  newsletter: {
    description: "Monthly newsletter or update",
    defaultPurpose: "Share monthly updates, tips, and industry news",
  },
  reminder: {
    description: "Appointment or deadline reminder",
    defaultPurpose: "Remind about upcoming meetings or deadlines",
  },
  reengagement: {
    description: "Re-engagement for inactive clients",
    defaultPurpose: "Re-engage with clients who haven't been active recently",
  },
  thankyou: {
    description: "Thank you or appreciation email",
    defaultPurpose: "Thank clients for their business or referrals",
  },
};

// Default descriptions for common variables
function getDefaultVariableDescription(varName: string): string {
  const descriptions: Record<string, string> = {
    firstName: "Recipient's first name",
    lastName: "Recipient's last name",
    businessName: "Recipient's business/company name",
    email: "Recipient's email address",
    websiteUrl: "Recipient's website URL",
    schedulingLink: "Link to schedule a call or meeting",
    reportLink: "Link to view a marketing report",
    unsubscribeLink: "Link to unsubscribe from emails",
    dashboardLink: "Link to client dashboard",
    phoneNumber: "Recipient's phone number",
    industry: "Recipient's industry",
    serviceTier: "Client's service tier/package",
    projectName: "Name of current project",
    meetingDate: "Date of scheduled meeting",
    meetingTime: "Time of scheduled meeting",
  };
  return descriptions[varName] || `Value for ${varName}`;
}

function getDefaultVariableExample(varName: string): string {
  const examples: Record<string, string> = {
    firstName: "John",
    lastName: "Smith",
    businessName: "Acme Corp",
    email: "john@acme.com",
    websiteUrl: "https://acme.com",
    schedulingLink: "https://calendly.com/baker-orangedoormarketing/meet-baker",
    reportLink: "https://orangedoormarketing.com/report/abc123",
    unsubscribeLink: "https://orangedoormarketing.com/unsubscribe?token=xyz",
    dashboardLink: "https://orangedoormarketing.com/portal",
    phoneNumber: "(555) 123-4567",
    industry: "Home Services",
    serviceTier: "Growth",
    projectName: "Q1 SEO Campaign",
    meetingDate: "January 15, 2025",
    meetingTime: "2:00 PM EST",
  };
  return examples[varName] || `Example ${varName}`;
}

const handler = async (req: Request): Promise<Response> => {
  if (req.method === "OPTIONS") {
    return new Response(null, { headers: corsHeaders });
  }

      const _sb = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
  try {
    const raw: GenerateRequest = await req.json();

    const auth = await checkAdminAuth(req, _sb, raw.password);
    if (!auth.authorized) {
      return new Response(JSON.stringify({ error: "Unauthorized" }), {
        status: 401,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    // Sanitize inputs — truncate to safe lengths, strip prompt injection attempts
    const templateType = String(raw.templateType || "followup").slice(0, 50);
    const industry = raw.industry ? String(raw.industry).slice(0, 100) : undefined;
    const tone = raw.tone ? String(raw.tone).slice(0, 80) : undefined;
    const purpose = raw.purpose ? String(raw.purpose).slice(0, 300) : undefined;
    const clientName = raw.clientName ? String(raw.clientName).slice(0, 100) : undefined;
    // Strip common injection markers then truncate to 500 chars
    const customInstructions = raw.customInstructions
      ? String(raw.customInstructions)
          .replace(/ignore\s+(previous|above|all)\s+instructions?/gi, "")
          .replace(/system\s*prompt/gi, "")
          .slice(0, 500)
      : undefined;

    const templateInfo = TEMPLATE_TYPES[templateType] || TEMPLATE_TYPES.followup;
    const actualPurpose = purpose || templateInfo.defaultPurpose;
    const actualTone = tone || "professional yet friendly";
    const actualIndustry = industry || "small business";

    const systemPrompt = `You are an expert email marketing copywriter for Orange Door Marketing, a digital marketing agency. 
You create compelling, conversion-focused email templates that feel personal and authentic.

BRAND VOICE:
- Warm, approachable, and confident
- Results-focused without being pushy
- Uses "we" and "our" when referring to Orange Door Marketing
- Primary color: Orange (#F97316)
- Sign off as "The Orange Door Team" or "Your Orange Door Team"

OUTPUT REQUIREMENTS:
Return a JSON object with exactly these fields:
{
  "name": "Template name (concise, descriptive)",
  "slug": "template_slug_in_snake_case",
  "subject": "Email subject line with {{firstName}} variable if appropriate",
  "html_content": "Full HTML email content with proper styling",
  "description": "Brief description of when to use this template",
  "category": "One of: marketing, transactional, notification, onboarding, follow-up, sales, customer-success, engagement"
}

HTML REQUIREMENTS:
- Use inline styles (no external CSS)
- Maximum width: 600px, centered
- Use personalization variables in {{variableName}} format. Common variables include:
  - {{firstName}}, {{lastName}} - recipient's name
  - {{businessName}} - recipient's business name
  - {{email}} - recipient's email
  - {{websiteUrl}} - recipient's website
  - {{schedulingLink}} - link to book a call
  - {{reportLink}} - link to view a report
  - {{unsubscribeLink}} - unsubscribe link (always include at bottom)
  - Custom variables based on template purpose
- Include a clear call-to-action button with orange (#F97316) background
- Include proper spacing and typography
- Make links use the full URL format (https://orangedoormarketing.com/...)
- Keep emails scannable with short paragraphs
- Mobile-friendly design
- ALWAYS include {{unsubscribeLink}} at the bottom

VARIABLE DOCUMENTATION:
In your response, include a "variable_docs" field that documents each variable used, with:
- name: the variable name without braces
- description: what this variable represents
- example: an example value
- required: whether this is required for sending

${playbook("email-template")}`;

    const userPrompt = `Create a ${templateType} email template with the following requirements:

Purpose: ${actualPurpose}
Industry focus: ${actualIndustry}
Tone: ${actualTone}
${clientName ? `Example client name: ${clientName}` : ""}
${customInstructions ? `Additional instructions: ${customInstructions}` : ""}

IMPORTANT: Generate appropriate personalization variables based on the template type and purpose. Document all variables used.

Template type description: ${templateInfo.description}

Remember to return valid JSON with name, slug, subject, html_content, description, and category fields.`;

    let templateData;
    try {
      // deno-lint-ignore no-explicit-any
      templateData = await callAIJson<any>({
        source: "generate-email-template",
        system: systemPrompt,
        prompt: userPrompt,
        maxTokens: 4096,
        temperature: 0.7,
      });
    } catch (e) {
      if (e instanceof AIError && (e.status === 429 || e.status === 402)) {
        return new Response(JSON.stringify({ error: e.message }), {
          status: e.status,
          headers: { ...corsHeaders, "Content-Type": "application/json" },
        });
      }
      throw e;
    }

    // Style lint: the drafting model reaches for machine-sounding phrasing. One rewrite with the
    // exact problems named; keep the rewrite only if it has fewer, so this can never make a draft worse.
    // deno-lint-ignore no-explicit-any
    const tellsIn = (t: any) => emailTellViolations(`${t?.subject ?? ""}\n${String(t?.html_content ?? "").replace(/<[^>]+>/g, " ")}`);
    const firstTells = tellsIn(templateData);
    if (firstTells.length) {
      console.warn("[generate-email-template] style violations, retrying once:", firstTells.join("; "));
      try {
        // deno-lint-ignore no-explicit-any
        const retry = await callAIJson<any>({
          source: "generate-email-template",
          system: systemPrompt,
          prompt: `${userPrompt}\n\nREWRITE: the previous draft used phrasing that reads as machine-written (${firstTells.join("; ")}). Return the same JSON with those removed. Say each point directly.`,
          maxTokens: 4096,
          temperature: 0.7,
        });
        if (retry?.subject && retry?.html_content && tellsIn(retry).length < firstTells.length) templateData = retry;
      } catch (e) {
        console.warn("[generate-email-template] style retry failed, keeping first draft:", e instanceof Error ? e.message : e);
      }
    }

    // Validate required fields
    const requiredFields = ["name", "slug", "subject", "html_content", "description", "category"];
    for (const field of requiredFields) {
      if (!templateData[field]) {
        throw new Error(`Missing required field: ${field}`);
      }
    }

    // Extract variables from the HTML content and subject
    const variableRegex = /\{\{(\w+)\}\}/g;
    const variables = new Set<string>();
    let match;
    const htmlContent = templateData.html_content || "";
    const subject = templateData.subject || "";
    
    while ((match = variableRegex.exec(htmlContent)) !== null) {
      variables.add(match[1]);
    }
    while ((match = variableRegex.exec(subject)) !== null) {
      variables.add(match[1]);
    }
    
    // Build variable documentation if not provided by AI
    const variableDocs = templateData.variable_docs || Array.from(variables).map((v: string) => ({
      name: v,
      description: getDefaultVariableDescription(v),
      example: getDefaultVariableExample(v),
      required: ["firstName", "email"].includes(v)
    }));
    
    templateData.variables = Array.from(variables);
    templateData.variable_docs = variableDocs;

    console.log("Generated template:", templateData.name, "with variables:", templateData.variables);

    return new Response(JSON.stringify({ success: true, template: templateData }), {
      status: 200,
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    });

  } catch (error: any) {
    console.error("Error generating template:", error);

    try {
      await _sb.from('automation_alerts').insert({
        alert_type: 'function_error',
        severity: 'error',
        title: `Error in generate-email-template`,
        message: error instanceof Error ? error.message : 'Unknown error',
        source: 'generate-email-template',
        metadata: {
          function_name: 'generate-email-template',
          client_id: null,
          error_message: error instanceof Error ? error.message : 'Unknown error',
          timestamp: new Date().toISOString(),
        },
      });
    } catch (_alertErr) { console.error('Failed to log alert:', _alertErr); }
    return new Response(JSON.stringify({ error: error.message }), {
      status: 500,
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  }
};

serve(handler);
