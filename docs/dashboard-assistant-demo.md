# Super Admin: demoing Ask

Sign in on the MNCH site as a Super Admin and open **Ask** on Home or Dashboard. These examples use the same V4 analytics query as the dashboard, not a model-generated count. They do not consume a Bazaarlink request.

1. Ask **How many ANC clients this year?** This is the dashboard ANC headcount, not the number of visits.
2. Before it finishes, ask **Chart ANC visits by facility last month**. This counts services, grouped by facility. Each answer stays beside its own question even if the second one finishes first.
3. Ask **အမေ ဘယ်နှစ်ယောက် ကလေးဘယ်နှစ်ယောက်လဲ** for a breakdown of the dashboard’s mother and baby registration figures. These categories are not a delivery count.
4. Ask **TB ဖြစ်နေတဲ့ မေမေ ဘယ်နှစ်ယောက်ရှိလဲ** for the ANC client headcount flagged for TB symptoms or suspected TB. Ask **What percentage of ANC clients were flagged for TB?** for the proportion instead. This indicator does not establish a confirmed TB diagnosis.

With no location or time in the question, Ask defaults to all facilities in Nay Pyi Taw, all time. To check a result on Dashboard, use the same period, geography **and indicator**. Month boundaries use Myanmar time. The dashboard's existing cache is shared: a first request can take longer and results are not a guarantee of instantaneous updates.

Ask supports three outstanding questions per panel. It is not a background job queue that survives a page reload. Less common requests can require the model; the examples above do not. For form fields outside V4 such as Goiter, a bounded record read may return a partial result. Do not present a partial result as a regional total.
