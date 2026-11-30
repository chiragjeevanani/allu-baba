INSERT INTO languages (code,name,native_name,ui_enabled,sort_order) VALUES
 ('te','Telugu','తెలుగు',true,1),('en','English','English',true,2),('hi','Hindi','हिन्दी',false,3),
 ('ta','Tamil','தமிழ்',false,4),('ml','Malayalam','മലയാളം',false,5),('kn','Kannada','ಕನ್ನಡ',false,6);

INSERT INTO roles VALUES
 ('moderator','Content Moderator','Reviews assigned reports and content'),
 ('editor','Content Editor','Manages assigned news, movies, OTT and discovery content'),
 ('super_admin','Super Admin','Full platform administration');

INSERT INTO genres (name,name_te) VALUES ('Action','యాక్షన్'),('Drama','డ్రామా'),('Comedy','కామెడీ'),('Romance','రొమాన్స్'),
 ('Thriller','థ్రిల్లర్'),('Family','ఫ్యామిలీ'),('Historical','చారిత్రకం'),('Fantasy','ఫాంటసీ');

INSERT INTO job_categories (name,name_te) VALUES ('Acting','నటన'),('Direction','దర్శకత్వం'),('Assistant direction','సహాయ దర్శకత్వం'),
 ('Camera','కెమెరా'),('Editing','ఎడిటింగ్'),('Production','నిర్మాణం'),('Writing','రచన'),('Makeup','మేకప్'),
 ('Costume','కాస్ట్యూమ్'),('Sound','సౌండ్'),('Other film roles','ఇతర సినిమా ఉద్యోగాలు');

INSERT INTO ticket_providers (name,domains,sort_order) VALUES
 ('BookMyShow',ARRAY['bookmyshow.com'],1),('District',ARRAY['district.in'],2),
 ('PVR',ARRAY['pvrcinemas.com'],3),('INOX',ARRAY['inoxmovies.com'],4);

INSERT INTO ott_platforms (name,homepage_url,domains,sort_order) VALUES
 ('Netflix','https://www.netflix.com',ARRAY['netflix.com'],1),
 ('Amazon Prime Video','https://www.primevideo.com',ARRAY['primevideo.com','amazon.in'],2),
 ('JioHotstar','https://www.hotstar.com',ARRAY['hotstar.com','jiohotstar.com'],3),
 ('ZEE5','https://www.zee5.com',ARRAY['zee5.com'],4),
 ('Sony LIV','https://www.sonyliv.com',ARRAY['sonyliv.com'],5),
 ('Aha','https://www.aha.video',ARRAY['aha.video'],6),
 ('Sun NXT','https://www.sunnxt.com',ARRAY['sunnxt.com'],7),
 ('ManoramaMAX','https://www.manoramamax.com',ARRAY['manoramamax.com'],8);

-- Commercial values are product-owner decisions, so everything paid or rewarded ships switched off.
INSERT INTO subscription_plans (key,name,name_te,price,validity_days,sort_order) VALUES
 ('regular','Regular','రెగ్యులర్',9900,30,1),('super','Super','సూపర్',19900,30,2);

INSERT INTO points_rules (key,description,description_te,points,daily_limit,expiry_days) VALUES
 ('profile_completed','Complete your profile','మీ ప్రొఫైల్ పూర్తి చేయండి',0,1,365),
 ('post_published','Publish a post','పోస్ట్ ప్రచురించండి',0,3,365),
 ('referral_rewarded','A friend you invited joins and qualifies','మీరు ఆహ్వానించిన స్నేహితులు చేరి అర్హత సాధిస్తే',0,10,365);

INSERT INTO app_settings (key,value,description,is_public) VALUES
 ('subscriptions_enabled','false','Allow members to buy Regular and Super plans',true),
 ('fotd_enabled','false','Allow Fan of the Day bookings',true),
 ('fotd_rules','{"en":"Fan of the Day rules have not been published yet.","te":"ఫ్యాన్ ఆఫ్ ది డే నియమాలు ఇంకా ప్రచురించలేదు."}','Booking, cancellation, refund and rescheduling rules shown before payment',true),
 ('fotd_cancel_cutoff_hours','48','Hours before a slot starts until which a member may cancel and request a refund',true),
 ('fotd_min_account_age_days','0','Account age in days required to book Fan of the Day',true),
 ('post_moderation_mode','"flagged"','auto: publish at once. flagged: queue posts with a blocked word. queue: review every post',false),
 ('blocked_words','[]','Words that send a post or comment to the review queue',false),
 ('job_submissions_enabled','true','Allow members to submit jobs for review',true),
 ('referral_qualifying_event','"onboarding"','What an invited friend must do: onboarding or first_post',true),
 ('referral_daily_review_threshold','5','Referrals per inviter per day before new ones need manual review',false),
 ('appeals_enabled','true','Allow members to appeal moderation decisions',true),
 ('terms_version','"draft-1"','Version recorded when a member accepts the terms',true),
 ('support_contact','""','Public grievance contact shown to members',true);

INSERT INTO legal_pages (slug,language,title,body) VALUES
 ('terms','en','Terms of Use','Draft placeholder. The product owner must publish reviewed terms before launch.'),
 ('terms','te','వినియోగ నిబంధనలు','ముసాయిదా మాత్రమే. ప్రారంభానికి ముందు సమీక్షించిన నిబంధనలు ప్రచురించాలి.'),
 ('privacy','en','Privacy Policy','Draft placeholder. The product owner must publish a reviewed privacy policy before launch.'),
 ('privacy','te','గోప్యతా విధానం','ముసాయిదా మాత్రమే. ప్రారంభానికి ముందు సమీక్షించిన విధానం ప్రచురించాలి.');
